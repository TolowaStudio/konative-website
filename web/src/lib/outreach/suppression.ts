/**
 * One suppression source (Twenty) and one check every send path calls (K-09).
 *
 * Live Person fields on crm.tolowastudio.com (read 2026-12-14):
 * - do-not-contact: `doNotContact = true`
 * - opt-outs: `outreachStatus = OPTED_OUT`
 * - bounces / not mailable: `mailable = false` (there is no BOUNCED person status)
 * - legacy bulk queue: `outreachStatus = QUEUED` (warm-path already refuses these)
 * - July 2026 bulk recipients (TOL-3553): a Twenty note titled
 *   `konative-suppression:july-2026-bulk` targeted at the person (`targetPerson`).
 *   Same workspace, not a second list. Node matching still treats DNC / BOUNCED
 *   if a record carries those strings.
 *
 * FAIL-CLOSED: if Twenty is not configured, unreachable, or a cohort note has
 * no address, nobody is cleared.
 * `sendOutreachEmail` calls `assertNotSuppressed`. K-10 calls it from
 * `evaluateInquiryAutoReply` and from `sendInquiryAutoReply` (`sendPaths.ts`).
 * K-11 calls `checkTwentySuppression`. K-12 calls it from campaign Mailgun
 * (`sendOutreachEmail`) and from `ntia-outreach-send`.
 * Read-only: this module never writes to Twenty.
 */

/** Statuses recognized on a person node. DNC and BOUNCED are not live enums. */
export const SUPPRESSED_OUTREACH_STATUSES = ["OPTED_OUT", "QUEUED", "DNC", "BOUNCED"] as const;

/** Enum values that exist on Person.outreachStatus and are safe to filter on. */
export const TWENTY_SUPPRESSION_STATUS_FILTER = ["OPTED_OUT", "QUEUED"] as const;

export const JULY_2026_BULK_NOTE_TITLE = "konative-suppression:july-2026-bulk";

export type SuppressionChecker = (emails: string[]) => Promise<SuppressionResult>;

export type SuppressionResult =
  | { ok: true; blocked: string[] }
  | { ok: false; reason: string };

export function normalizeEmail(value: string): string {
  const raw = value.trim();
  const m = raw.match(/<([^>]+)>/); // "Name <a@b.com>"
  return (m ? m[1] : raw).trim().toLowerCase();
}

/**
 * Fetch every suppressed person (not "people matching these emails"): Twenty
 * cannot filter inside `additionalEmails`, and matching locally on primary AND
 * additional addresses means a suppressed secondary address still blocks.
 */
/** Split a recipient value (string or array, possibly comma/semicolon-joined) into addresses. */
export function splitRecipients(to: string | string[]): string[] {
  const parts = (Array.isArray(to) ? to : [to]).flatMap((v) => v.split(/[,;]/));
  return parts.map(normalizeEmail).filter(Boolean);
}

function suppressedPeopleQuery(after: string | null): string {
  const statuses = TWENTY_SUPPRESSION_STATUS_FILTER.join(", ");
  const cursor = after ? `, after: ${JSON.stringify(after)}` : "";
  return `{ people(first: 200${cursor}, filter: { or: [
    { doNotContact: { eq: true } },
    { mailable: { eq: false } },
    { outreachStatus: { in: [${statuses}] } }
  ] }) {
    pageInfo { hasNextPage endCursor }
    edges { node { emails { primaryEmail additionalEmails } doNotContact outreachStatus mailable } }
  } }`;
}

function julyBulkNotesQuery(after: string | null): string {
  const cursor = after ? `, after: ${JSON.stringify(after)}` : "";
  const title = JSON.stringify(JULY_2026_BULK_NOTE_TITLE);
  return `{ notes(first: 200${cursor}, filter: { title: { eq: ${title} } }) {
    pageInfo { hasNextPage endCursor }
    edges { node { noteTargets { edges { node { targetPerson { emails { primaryEmail additionalEmails } } } } } } }
  } }`;
}

const MAX_PAGES = 100;

export interface TwentySuppressionDeps {
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
}

interface EmailsField {
  primaryEmail?: string;
  additionalEmails?: string[] | null;
}

interface PageInfo {
  hasNextPage?: boolean;
  endCursor?: string | null;
}

/** Pure: is this Twenty person node suppressed? */
export function isSuppressedPerson(node: {
  doNotContact?: unknown;
  outreachStatus?: unknown;
  mailable?: unknown;
}): boolean {
  if (node.doNotContact === true) return true;
  if (node.mailable === false) return true;
  const status = typeof node.outreachStatus === "string" ? node.outreachStatus.toUpperCase() : "";
  return (SUPPRESSED_OUTREACH_STATUSES as readonly string[]).includes(status);
}

function addressesOf(emails: EmailsField | null | undefined): string[] {
  if (!emails) return [];
  const raw = [emails.primaryEmail, ...(emails.additionalEmails ?? [])];
  return raw.map((value) => (value ? normalizeEmail(value) : "")).filter(Boolean);
}

async function graphql(
  fetchImpl: typeof fetch,
  base: string,
  token: string,
  query: string,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; reason: string }> {
  let res: Response;
  try {
    res = await fetchImpl(`${base}/graphql`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ query }),
    });
  } catch {
    return { ok: false, reason: "suppression-source-unreachable" };
  }
  if (!res.ok) return { ok: false, reason: `suppression-source-http-${res.status}` };
  let body: { data?: Record<string, unknown>; errors?: unknown[] };
  try {
    body = await res.json();
  } catch {
    return { ok: false, reason: "suppression-source-invalid-json" };
  }
  if (body.errors?.length || !body.data) return { ok: false, reason: "suppression-source-error" };
  return { ok: true, data: body.data };
}

async function collectPages(
  fetchImpl: typeof fetch,
  base: string,
  token: string,
  queryFor: (after: string | null) => string,
  read: (
    data: Record<string, unknown>,
  ) => { ok: true; emails: string[]; pageInfo?: PageInfo } | { ok: false; reason: string },
): Promise<{ ok: true; emails: string[] } | { ok: false; reason: string }> {
  const emails: string[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await graphql(fetchImpl, base, token, queryFor(after));
    if (!result.ok) return result;
    const parsed = read(result.data);
    if (!parsed.ok) return parsed;
    emails.push(...parsed.emails);
    const info = parsed.pageInfo;
    if (!info?.hasNextPage) return { ok: true, emails };
    if (!info.endCursor) return { ok: false, reason: "suppression-source-error" };
    after = info.endCursor;
  }
  return { ok: false, reason: "suppression-source-too-large" };
}

function readSuppressedPeople(
  data: Record<string, unknown>,
): { ok: true; emails: string[]; pageInfo?: PageInfo } | { ok: false; reason: string } {
  const people = data.people as
    | { edges?: { node?: Parameters<typeof isSuppressedPerson>[0] & { emails?: EmailsField } }[]; pageInfo?: PageInfo }
    | undefined;
  if (!people) return { ok: false, reason: "suppression-source-error" };
  const emails: string[] = [];
  for (const edge of people.edges ?? []) {
    if (!edge?.node || !isSuppressedPerson(edge.node)) continue;
    emails.push(...addressesOf(edge.node.emails));
  }
  return { ok: true, emails, pageInfo: people.pageInfo };
}

function readJulyBulkNotes(
  data: Record<string, unknown>,
): { ok: true; emails: string[]; pageInfo?: PageInfo } | { ok: false; reason: string } {
  const notes = data.notes as
    | {
        edges?: {
          node?: {
            noteTargets?: {
              edges?: { node?: { targetPerson?: { emails?: EmailsField } | null } }[];
            };
          };
        }[];
        pageInfo?: PageInfo;
      }
    | undefined;
  if (!notes) return { ok: false, reason: "suppression-source-error" };
  const emails: string[] = [];
  for (const edge of notes.edges ?? []) {
    for (const target of edge?.node?.noteTargets?.edges ?? []) {
      const addrs = addressesOf(target?.node?.targetPerson?.emails);
      if (addrs.length === 0) return { ok: false, reason: "suppression-source-error" };
      emails.push(...addrs);
    }
  }
  return { ok: true, emails, pageInfo: notes.pageInfo };
}

export function createTwentySuppressionChecker(deps: TwentySuppressionDeps = {}): SuppressionChecker {
  return async (emails) => {
    const env = deps.env ?? process.env;
    const token = (env.TWENTY_API_TOKEN || env.TWENTY_API_KEY || "").trim();
    const base = (env.TWENTY_API_URL || "").trim().replace(/\/+$/, "");
    if (!token || !base) return { ok: false, reason: "suppression-source-not-configured" };

    const wanted = [...new Set(emails.flatMap((e) => splitRecipients(e)))];
    if (wanted.length === 0) return { ok: true, blocked: [] };

    const fetchImpl = deps.fetchImpl ?? fetch;
    const people = await collectPages(fetchImpl, base, token, suppressedPeopleQuery, readSuppressedPeople);
    if (!people.ok) return people;
    const july = await collectPages(fetchImpl, base, token, julyBulkNotesQuery, readJulyBulkNotes);
    if (!july.ok) return july;

    const blocked = new Set([...people.emails, ...july.emails]);
    return { ok: true, blocked: wanted.filter((e) => blocked.has(e)) };
  };
}

/** The shared check. Returns `{ok:true}` only when every recipient is cleared. */
export async function assertNotSuppressed(
  to: string | string[],
  checker: SuppressionChecker = createTwentySuppressionChecker(),
): Promise<{ ok: true } | { ok: false; reason: string; blocked?: string[] }> {
  const emails = splitRecipients(to);
  if (emails.length === 0) return { ok: false, reason: "no-recipients" };
  const result = await checker(emails);
  if (!result.ok) return { ok: false, reason: result.reason };
  if (result.blocked.length > 0) return { ok: false, reason: "suppressed", blocked: result.blocked };
  return { ok: true };
}
