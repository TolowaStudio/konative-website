/**
 * KON-47 Twenty suppression check for repo scripts (mirrors web/src/lib/outreach/suppression.ts).
 */

/** Statuses recognized on a person node. DNC and BOUNCED are not live Twenty enum values. */
export const SUPPRESSED_OUTREACH_STATUSES = ['OPTED_OUT', 'QUEUED', 'DNC', 'BOUNCED'];
/**
 * Enum values that exist on Person.outreachStatus. Twenty rejects the whole query when a
 * filter names any other value, so never add DNC or BOUNCED here (web/docs/decisions.md,
 * K-09). Do-not-contact is `doNotContact = true` and a bounce is `mailable = false`; the
 * query asks for both.
 */
export const TWENTY_SUPPRESSION_STATUS_FILTER = ['OPTED_OUT', 'QUEUED'];
export const JULY_2026_BULK_NOTE_TITLE = 'konative-suppression:july-2026-bulk';
const MAX_PAGES = 100;

export function normalizeEmail(value) {
  const raw = String(value ?? '').trim();
  const m = raw.match(/<([^>]+)>/);
  return (m ? m[1] : raw).trim().toLowerCase();
}

export function splitRecipients(to) {
  const parts = (Array.isArray(to) ? to : [to]).flatMap((v) => String(v).split(/[,;]/));
  return parts.map(normalizeEmail).filter(Boolean);
}

export function isSuppressedPerson(node) {
  if (node?.doNotContact === true) return true;
  if (node?.mailable === false) return true;
  const status = typeof node.outreachStatus === 'string' ? node.outreachStatus.toUpperCase() : '';
  return SUPPRESSED_OUTREACH_STATUSES.includes(status);
}

/** Primary and additional addresses of a Twenty `emails` field, normalized. */
export function addressesOf(emails) {
  if (!emails) return [];
  return [emails.primaryEmail, ...(emails.additionalEmails ?? [])]
    .map((v) => (v ? normalizeEmail(v) : ''))
    .filter(Boolean);
}

function suppressedPeopleQuery(after) {
  const statuses = TWENTY_SUPPRESSION_STATUS_FILTER.join(', ');
  const cursor = after ? `, after: ${JSON.stringify(after)}` : '';
  return `{ people(first: 200${cursor}, filter: { or: [
    { doNotContact: { eq: true } },
    { mailable: { eq: false } },
    { outreachStatus: { in: [${statuses}] } }
  ] }) {
    pageInfo { hasNextPage endCursor }
    edges { node { id emails { primaryEmail additionalEmails } doNotContact outreachStatus mailable } }
  } }`;
}

function julyBulkNotesQuery(after) {
  const cursor = after ? `, after: ${JSON.stringify(after)}` : '';
  const title = JSON.stringify(JULY_2026_BULK_NOTE_TITLE);
  return `{ notes(first: 200${cursor}, filter: { title: { eq: ${title} } }) {
    pageInfo { hasNextPage endCursor }
    edges { node { noteTargets { edges { node { targetPerson { id emails { primaryEmail additionalEmails } } } } } } }
  } }`;
}

async function graphql(fetchImpl, base, token, query) {
  let res;
  try {
    res = await fetchImpl(`${base}/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ query }),
    });
  } catch {
    return { ok: false, reason: 'suppression-source-unreachable' };
  }
  if (!res.ok) return { ok: false, reason: `suppression-source-http-${res.status}` };
  let body;
  try {
    body = await res.json();
  } catch {
    return { ok: false, reason: 'suppression-source-invalid-json' };
  }
  if (body.errors?.length || !body.data) return { ok: false, reason: 'suppression-source-error' };
  return { ok: true, data: body.data };
}

async function collectPages(fetchImpl, base, token, queryFor, read) {
  const emails = [];
  const personIds = [];
  let after = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await graphql(fetchImpl, base, token, queryFor(after));
    if (!result.ok) return result;
    const parsed = read(result.data);
    if (!parsed.ok) return parsed;
    emails.push(...parsed.emails);
    personIds.push(...parsed.personIds);
    const info = parsed.pageInfo;
    if (!info?.hasNextPage) return { ok: true, emails, personIds };
    if (!info.endCursor) return { ok: false, reason: 'suppression-source-error' };
    after = info.endCursor;
  }
  return { ok: false, reason: 'suppression-source-too-large' };
}

function readSuppressedPeople(data) {
  const people = data.people;
  if (!people) return { ok: false, reason: 'suppression-source-error' };
  const emails = [];
  const personIds = [];
  for (const edge of people.edges ?? []) {
    if (!edge?.node || !isSuppressedPerson(edge.node)) continue;
    emails.push(...addressesOf(edge.node.emails));
    if (edge.node.id) personIds.push(edge.node.id);
  }
  return { ok: true, emails, personIds, pageInfo: people.pageInfo };
}

function readJulyBulkNotes(data) {
  const notes = data.notes;
  if (!notes) return { ok: false, reason: 'suppression-source-error' };
  const emails = [];
  const personIds = [];
  for (const edge of notes.edges ?? []) {
    for (const target of edge?.node?.noteTargets?.edges ?? []) {
      const addrs = addressesOf(target?.node?.targetPerson?.emails);
      if (addrs.length === 0) return { ok: false, reason: 'suppression-source-error' };
      emails.push(...addrs);
      if (target.node.targetPerson.id) personIds.push(target.node.targetPerson.id);
    }
  }
  return { ok: true, emails, personIds, pageInfo: notes.pageInfo };
}

/**
 * Everyone Twenty says not to email, by lowercased address and by person id. The id still
 * matches a contact loaded earlier under an address the person no longer has.
 * @returns {Promise<{ emails: Set<string>, personIds: Set<string> }>}
 */
export async function fetchSuppression({ baseUrl, token, fetchImpl = fetch }) {
  const people = await collectPages(fetchImpl, baseUrl, token, suppressedPeopleQuery, readSuppressedPeople);
  if (!people.ok) throw new Error(people.reason);
  const july = await collectPages(fetchImpl, baseUrl, token, julyBulkNotesQuery, readJulyBulkNotes);
  if (!july.ok) throw new Error(july.reason);
  return {
    emails: new Set([...people.emails, ...july.emails]),
    personIds: new Set([...people.personIds, ...july.personIds]),
  };
}

export async function assertNotSuppressedEmails(emails, deps) {
  const wanted = [...new Set(splitRecipients(emails))];
  if (wanted.length === 0) return { ok: true, blocked: [] };
  const { emails: blockedSet } = await fetchSuppression(deps);
  const blocked = wanted.filter((e) => blockedSet.has(e));
  return { ok: true, blocked };
}
