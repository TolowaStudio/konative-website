// KON-64: decision logic for the Konative send cadence and morning pulse.
// The builder inlines this file into n8n Code nodes, so it must stay self-contained:
// no imports, and `export` only at the start of a line.

export const TIME_ZONE = 'America/Los_Angeles';
export const SEND_WEEKDAYS = [2, 3, 4]; // Tue, Wed, Thu
export const SLOT_HOURS = [8, 9, 10, 11]; // one batch per hour
export const CAMPAIGN_PREFIX = 'KON-CADENCE';
export const CADENCE_TAG = 'kon-cadence';
export const MASTER_TAG = 'cadence-master';
export const SEED_TAG = 'cadence-seed';
export const SOURCE_LIST_ID = 3;
export const SOURCE_LIST_NAME_PREFIX = 'Konative — Tribal Broadband';
export const TEST_LIST_ID = 5;
export const BOUNCE_LIMIT = 0.02; // a rate at or above this breaches
export const COMPLAINT_LIMIT = 0.001;
export const SEED_CAP = 15;
export const KIT_ACCOUNT_EMAIL = 'konative@tolowa.net';

const DAY_MS = 86400000;

export function localParts(date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(date).map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const weekdayOf = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

export function nextSendDay(day) {
  let next = addDays(day, 1);
  while (!SEND_WEEKDAYS.includes(weekdayOf(next))) next = addDays(next, 1);
  return next;
}

export function normalizeEmail(value) {
  const raw = String(value ?? '').trim();
  const bracketed = raw.match(/<([^>]+)>/);
  return (bracketed ? bracketed[1] : raw).trim().toLowerCase();
}

const isDate = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isAddress = (value) => value === null || typeof value === 'string';

/** Twenty GraphQL pages for one connection. Anything short of a complete read throws. */
function connectionEdges(pages, field) {
  if (!pages?.length) throw new Error(`twenty ${field}: no response`);
  const edges = [];
  for (const page of pages) {
    if (page?.errors?.length || !Array.isArray(page?.data?.[field]?.edges)) throw new Error(`twenty ${field}: query failed`);
    edges.push(...page.data[field].edges);
  }
  if (pages[pages.length - 1].data[field].pageInfo?.hasNextPage !== false) {
    throw new Error(`twenty ${field}: not every page was read`);
  }
  return edges;
}

/** Everyone Twenty says not to email: every address on the person, and the person id. */
export function suppressionFromTwenty(peoplePages, notePages) {
  const emails = new Set();
  const personIds = new Set();
  const add = (person) => {
    // Someone may have no address (empty or null), but a missing or mistyped field is a broken read.
    const additional = person?.emails?.additionalEmails;
    const readable = typeof person?.id === 'string' && person.id !== '' && isAddress(person.emails?.primaryEmail) &&
      (additional === null || (Array.isArray(additional) && additional.every((a) => typeof a === 'string')));
    if (!readable) throw new Error('twenty: unreadable person record');
    const all = [person.emails.primaryEmail, ...(additional ?? [])];
    const found = all.map(normalizeEmail).filter(Boolean);
    found.forEach((e) => emails.add(e));
    personIds.add(person.id);
    return found.length;
  };
  for (const edge of connectionEdges(peoplePages, 'people')) add(edge.node);
  for (const edge of connectionEdges(notePages, 'notes')) {
    const targets = edge.node?.noteTargets;
    if (!Array.isArray(targets?.edges) || targets.pageInfo?.hasNextPage !== false) {
      throw new Error('twenty notes: not every note target was read');
    }
    for (const target of targets.edges) {
      if (!add(target.node?.targetPerson)) throw new Error('twenty notes: suppression note without an address');
    }
  }
  return { emails, personIds };
}

/** Opt-outs Listmonk already knows: unsubscribed from ANY list, blocklisted or disabled. */
export function addListmonkOptOuts(suppression, subscribers) {
  const emails = new Set(suppression.emails);
  const personIds = new Set(suppression.personIds);
  for (const s of subscribers) {
    const out = s.status !== 'enabled' || (s.lists ?? []).some((l) => l.subscription_status === 'unsubscribed');
    if (!out) continue;
    emails.add(normalizeEmail(s.email));
    if (s.attribs?.twenty_person_id) personIds.add(s.attribs.twenty_person_id);
  }
  return { emails, personIds };
}

export const isSuppressed = (subscriber, suppression) =>
  suppression.emails.has(normalizeEmail(subscriber.email)) ||
  suppression.personIds.has(subscriber.attribs?.twenty_person_id);

const onList = (subscriber, listId) => (subscriber.lists ?? []).find((l) => l.id === listId);
const inBatch = (subscriber, names) => (subscriber.lists ?? []).some((l) => names.has(l.name));
const batchNames = (cadence) => new Set(cadence.map((c) => c.name));
/** A batch counts as mailed only when the campaign with the list's name sent something. */
export const mailedBatches = (cadence) => batchNames(cadence.filter((c) => c.delivered));

/** Batch lists whose campaign never went out. Their contacts are still unmailed, and someone should look. */
export function abandonedBatches(lists, cadence) {
  const known = batchNames(cadence);
  return lists.map((l) => String(l.name ?? '')).filter((n) => n.startsWith(`${CAMPAIGN_PREFIX} `) && !known.has(n));
}

/** These can still send, so their contacts are held even though nothing has gone out yet. */
const PENDING_STATUSES = ['scheduled', 'running', 'paused'];

/**
 * Cadence campaigns that have mailed someone (`delivered`), still may (`pending`), or both. A draft,
 * or a cancelled or finished campaign with nothing sent, never went out and is left off.
 */
export function cadenceCampaigns(campaigns) {
  const pattern = new RegExp(`^${CAMPAIGN_PREFIX} T\\d+ (\\d{4}-\\d{2}-\\d{2}) s(\\d)( SEED)?$`);
  return campaigns.flatMap((c) => {
    const m = pattern.exec(c.name ?? '');
    const delivered = (c.sent ?? 0) > 0;
    const pending = PENDING_STATUSES.includes(c.status);
    if (!m || (!delivered && !pending)) return [];
    return [{ id: c.id, name: c.name, day: m[1], slot: Number(m[2]), seed: Boolean(m[3]), sent: c.sent ?? 0, toSend: c.to_send ?? 0, delivered, pending }];
  });
}

/** Breaches per send day. `knownDay` is when the latest bounce or complaint for it arrived. */
export function findBreaches(cadence, bounces) {
  const days = new Map();
  const dayOfCampaign = new Map();
  for (const c of cadence) {
    const d = days.get(c.day) ?? { day: c.day, sent: 0, bounced: new Set(), complained: new Set(), knownDay: c.day };
    d.sent += c.sent;
    days.set(c.day, d);
    dayOfCampaign.set(c.id, c.day);
  }
  for (const b of bounces) {
    const d = days.get(dayOfCampaign.get(b.campaign?.id));
    if (!d) continue;
    (b.type === 'complaint' ? d.complained : d.bounced).add(b.subscriber_uuid ?? b.subscriber_id ?? b.email);
    const seen = localParts(new Date(b.created_at)).day;
    if (seen > d.knownDay) d.knownDay = seen;
  }
  return [...days.values()].flatMap((d) => {
    if (!d.sent) return [];
    const bounceRate = d.bounced.size / d.sent;
    const complaintRate = d.complained.size / d.sent;
    if (bounceRate < BOUNCE_LIMIT && complaintRate < COMPLAINT_LIMIT) return [];
    return [{ day: d.day, sent: d.sent, bounced: d.bounced.size, complained: d.complained.size, bounceRate, complaintRate, knownDay: d.knownDay }];
  });
}

/** A breach skips the rest of its day and the next send day, then holds one phase lower for a week. */
export function guardrail(cadence, bounces, today) {
  const breaches = findBreaches(cadence, bounces);
  const active = breaches.filter((b) => today >= b.knownDay && today <= addDays(nextSendDay(b.knownDay), 7));
  const paused = active.some((b) => today <= nextSendDay(b.knownDay));
  return { paused, dropPhases: active.length ? 1 : 0, breaches: active };
}

/**
 * KON-62 ramp: seed (first 3 seed send days), Tier A 20→40/day to day 14, 60/day to day 21,
 * then 100/day. Days are calendar days since the first cadence send.
 */
export function rampPhase(cadence, today, dropPhases = 0) {
  const before = cadence.filter((c) => c.day < today);
  const seedDays = new Set(before.filter((c) => c.seed).map((c) => c.day)).size;
  const first = cadence.map((c) => c.day).sort()[0] ?? today;
  const dayNumber = daysBetween(first, today) + 1;
  let phase = 0;
  if (seedDays >= 3) phase = dayNumber <= 14 ? 1 : dayNumber <= 21 ? 2 : 3;
  phase = Math.max(0, phase - dropPhases);
  const cap = [SEED_CAP, dayNumber <= 6 ? 20 : dayNumber <= 9 ? 30 : 40, 60, 100][phase];
  return { phase, cap, seedOnly: phase === 0, tiers: phase === 1 ? ['A'] : ['A', 'B'], dayNumber, seedDays };
}

/** Seed goes out once a day; other days split the cap over the four slots. */
export function slotQuota(cap, slot, seedOnly) {
  if (seedOnly) return slot === 0 ? cap : 0;
  return Math.floor(cap / SLOT_HOURS.length) + (slot < cap % SLOT_HOURS.length ? 1 : 0);
}

/**
 * `taken` names the batch lists already mailed or waiting to send. `held` is the waiting ones:
 * seeds are mailed again on later days, but never while an earlier campaign can still reach them.
 */
export function selectBatch({ subscribers, sourceListId, suppression, size, tiers, seedOnly, taken = new Set(), held = new Set() }) {
  if (size <= 0) return [];
  const eligible = subscribers
    .filter((s) => {
      const membership = onList(s, sourceListId);
      if (!membership || membership.subscription_status === 'unsubscribed' || s.status !== 'enabled') return false;
      if (isSuppressed(s, suppression) || inBatch(s, held)) return false;
      return seedOnly || (membership.subscription_status === 'confirmed' && !inBatch(s, taken) && tiers.includes(s.attribs?.tier));
    })
    .sort((a, b) => a.id - b.id);
  if (seedOnly) return eligible.slice(0, size);

  // At most two contacts per company for this touch, counting those already taken.
  const perCompany = new Map();
  const companyOf = (s) => s.attribs?.company_id || `sub-${s.id}`;
  for (const s of subscribers.filter((x) => inBatch(x, taken))) perCompany.set(companyOf(s), (perCompany.get(companyOf(s)) ?? 0) + 1);
  const take = (tier, limit) => {
    const picked = [];
    for (const s of eligible) {
      if (picked.length >= limit) break;
      if (s.attribs.tier !== tier || (perCompany.get(companyOf(s)) ?? 0) >= 2) continue;
      perCompany.set(companyOf(s), (perCompany.get(companyOf(s)) ?? 0) + 1);
      picked.push(s);
    }
    return picked;
  };
  // Tier B is never more than 20% of a batch, so never more than 20% of a day.
  const reserveB = tiers.includes('B') ? Math.floor(size * 0.2) : 0;
  const bAvailable = Math.min(reserveB, eligible.filter((s) => s.attribs.tier === 'B').length);
  const a = take('A', size - bAvailable);
  const b = tiers.includes('B') ? take('B', Math.min(reserveB, Math.floor(a.length / 4))) : [];
  return [...a, ...b];
}

/** The fields each decision rests on. A row without them is a broken read, not an empty value. */
const READABLE_ROW = {
  lists: (r) => Number.isInteger(r.id) && typeof r.name === 'string',
  // Batch lists are matched by name, so a nameless entry would hide that someone was already picked.
  subscribers: (r) => Number.isInteger(r.id) && typeof r.email === 'string' && typeof r.status === 'string' &&
    Array.isArray(r.lists) &&
    r.lists.every((l) => Number.isInteger(l?.id) && typeof l.name === 'string' && typeof l.subscription_status === 'string'),
  campaigns: (r) => Number.isInteger(r.id) && typeof r.name === 'string' && typeof r.status === 'string' &&
    Number.isInteger(r.sent) && Number.isInteger(r.to_send) && Number.isInteger(r.bounces) && Array.isArray(r.lists) &&
    (r.started_at === null || isDate(r.started_at)),
  // A bounce need not belong to a campaign, but it must say whose it is or two would count as one.
  bounces: (r) => Number.isInteger(r.id) && typeof r.type === 'string' && isDate(r.created_at) &&
    (r.campaign === null || Number.isInteger(r.campaign?.id)) &&
    [r.subscriber_uuid, r.email].some((v) => typeof v === 'string' && v !== ''),
};

/** Every row of a listmonk collection. A short or unreadable answer throws: a hidden row could hide a breach. */
const results = (response, what) => {
  const rows = response?.data?.results;
  const total = response?.data?.total;
  if (!Array.isArray(rows) || typeof total !== 'number') throw new Error(`listmonk ${what}: unreadable`);
  if (total > rows.length) throw new Error(`listmonk ${what}: not every row was read`);
  if (!rows.every((r) => r && READABLE_ROW[what](r))) throw new Error(`listmonk ${what}: a row is unreadable`);
  return rows;
};

/**
 * A bounce read cannot vouch for itself: a broken one can look exactly like "no bounces" (an empty page
 * with a total of 0). Each campaign row counts its own bounces from the same table, so the rows, each
 * counted once by id, must cover those counts. Read the campaigns first: a bounce that lands in between only adds a row.
 */
function bounceRows(response, campaigns) {
  const rows = [...new Map(results(response, 'bounces').map((r) => [r.id, r])).values()];
  const read = new Map();
  for (const b of rows) read.set(b.campaign?.id, (read.get(b.campaign?.id) ?? 0) + 1);
  for (const c of campaigns) {
    const found = read.get(c.id) ?? 0;
    if (found < c.bounces) {
      throw new Error(`listmonk bounces: campaign ${c.id} reports ${c.bounces} but ${found} were read`);
    }
  }
  return rows;
}

/**
 * One slot of the cadence. Returns what to do; it writes nothing.
 * Any source it cannot read in full means no send and an alert.
 */
export function decideSend({ now, lists, subscribers, campaigns, bounces, master, twentyPeople, twentyNotes, inject = {} }) {
  const at = new Date(inject.now ?? now);
  const { day: today, hour } = localParts(at);
  const slot = SLOT_HOURS.indexOf(hour);
  const out = { action: 'skip', reason: '', today, slot, alerts: [], batchIds: [], optOutIds: [] };
  const skip = (reason, alert) => {
    out.reason = reason;
    if (alert) out.alerts.push({ code: reason, title: `Konative send skipped: ${reason}`, message: alert });
    return out;
  };

  let allLists, subs, allCampaigns, allBounces, suppression;
  try {
    allLists = results(lists, 'lists');
    subs = results(subscribers, 'subscribers');
    const readCampaigns = results(campaigns, 'campaigns');
    allCampaigns = [...readCampaigns, ...(inject.campaigns ?? [])];
    allBounces = [...bounceRows(bounces, readCampaigns), ...(inject.bounces ?? [])];
    suppression = addListmonkOptOuts(suppressionFromTwenty(twentyPeople, twentyNotes), subs);
  } catch (error) {
    return skip('source-unreadable', `${error.message}. Nothing was sent.`);
  }

  // Keep List 3 honest: an opt-out from a batch list only unsubscribes that list.
  out.optOutIds = subs
    .filter((s) => onList(s, SOURCE_LIST_ID) && onList(s, SOURCE_LIST_ID).subscription_status !== 'unsubscribed' && isSuppressed(s, suppression))
    .map((s) => s.id);
  out.suppressedOnSource = subs.filter((s) => onList(s, SOURCE_LIST_ID) && isSuppressed(s, suppression)).length;

  const cadence = cadenceCampaigns(allCampaigns);
  const abandoned = abandonedBatches(allLists, cadence);
  if (abandoned.length) {
    out.alerts.push({
      code: 'abandoned-batch',
      title: 'Konative: a batch never sent',
      message: `No campaign went out for ${abandoned.join(', ')}. Those contacts stay eligible; delete any leftover draft, do not start it.`,
    });
  }
  const stuck = cadence.filter((c) => c.pending && c.day < today).map((c) => c.name);
  if (stuck.length) {
    out.alerts.push({
      code: 'stuck-batch',
      title: 'Konative: a batch is stuck',
      message: `${stuck.join(', ')} is still waiting to send. Its contacts stay held until the campaign finishes or is cancelled.`,
    });
  }
  const delivered = cadence.filter((c) => c.delivered);
  const rail = guardrail(cadence, allBounces, today);
  out.guardrail = rail;
  if (rail.paused) {
    const b = rail.breaches[rail.breaches.length - 1];
    return skip('guardrail-breach', `${b.day}: ${b.bounced} bounced and ${b.complained} complaints of ${b.sent} sent. Batch skipped; the ramp drops one phase for a week.`);
  }
  const ramp = rampPhase(delivered, today, rail.dropPhases);
  Object.assign(out, ramp);

  if (slot < 0 || !SEND_WEEKDAYS.includes(weekdayOf(today))) return skip('outside-send-window');
  if (cadence.some((c) => c.day === today && c.slot === slot)) return skip('slot-already-sent');
  const sentToday = cadence.filter((c) => c.day === today).reduce((n, c) => n + Math.max(c.sent, c.toSend), 0);
  const size = Math.min(slotQuota(ramp.cap, slot, ramp.seedOnly), Math.max(0, ramp.cap - sentToday));
  if (size === 0) return skip('nothing-due-this-slot');

  const masters = allCampaigns.filter((c) => c.status === 'draft' && (c.tags ?? []).includes(MASTER_TAG));
  const draft = inject.master ?? (masters.length === 1 ? master?.data : null);
  if (!draft?.subject || !draft?.body) {
    return skip('no-master-campaign', `Need exactly one draft campaign tagged ${MASTER_TAG}; found ${masters.length}.`);
  }
  if (!draft.body.includes('UnsubscribeURL') || !draft.body.includes('East Wenatchee')) {
    return skip('master-missing-footer', 'The master campaign needs the unsubscribe link and the East Wenatchee address.');
  }

  let sourceList;
  if (ramp.seedOnly) {
    sourceList = allLists.find((l) => (l.tags ?? []).includes(SEED_TAG));
    if (!sourceList) return skip('no-seed-list', `No list is tagged ${SEED_TAG}.`);
  } else {
    sourceList = allLists.find((l) => l.id === SOURCE_LIST_ID);
    if (!sourceList?.name?.startsWith(SOURCE_LIST_NAME_PREFIX)) {
      return skip('source-list-mismatch', `List ${SOURCE_LIST_ID} is not the tribal broadband segment.`);
    }
  }

  const batch = selectBatch({
    subscribers: subs, sourceListId: sourceList.id, suppression, size, tiers: ramp.tiers, seedOnly: ramp.seedOnly,
    taken: batchNames(cadence),
    held: batchNames(cadence.filter((c) => c.pending)),
  });
  if (!batch.length) return skip('no-eligible-contacts', `Nobody on list ${sourceList.id} is eligible for phase ${ramp.phase}.`);

  out.action = 'send';
  out.reason = 'due';
  out.batchIds = batch.map((s) => s.id);
  out.name = `${CAMPAIGN_PREFIX} T1 ${today} s${slot}${ramp.seedOnly ? ' SEED' : ''}`;
  out.campaign = {
    name: out.name,
    subject: draft.subject,
    from_email: draft.from_email,
    content_type: draft.content_type,
    body: draft.body,
    template_id: draft.template_id,
    messenger: draft.messenger ?? 'email',
    headers: draft.headers ?? [],
    type: 'regular',
    tags: [CADENCE_TAG],
  };
  return out;
}

/** Signups since `since`. Kit filters by date only and returns newest first, so the exact cutoff is applied here. */
function kitCount(account, signups, since) {
  if (account?.account?.primary_email_address !== KIT_ACCOUNT_EMAIL) {
    return account?.account
      ? { signups: null, status: 'refused: the key is not for the Konative Kit account' }
      : { signups: null, status: 'unreadable: the Kit account check failed' };
  }
  const rows = signups?.subscribers;
  if (!Array.isArray(rows)) return { signups: null, status: 'unreadable: the Kit subscriber read failed' };
  if (!rows.every((r) => isDate(r?.created_at))) return { signups: null, status: 'unreadable: a Kit signup has no readable date' };
  const inWindow = rows.filter((r) => new Date(r.created_at) >= since).length;
  if (inWindow === rows.length && signups.pagination?.has_next_page !== false) {
    return { signups: null, status: 'unreadable: more signups than one page' };
  }
  return { signups: inWindow, status: 'ok' };
}

export function buildPulse({ now, campaigns, bounces, subscribers, replyNotes, captureNotes, kitAccount, kitSignups, kitConnected }) {
  const at = new Date(now);
  const since = new Date(at.getTime() - DAY_MS);
  const all = results(campaigns, 'campaigns');
  const subs = results(subscribers, 'subscribers');
  const real = all.filter((c) => !(c.lists?.length && c.lists.every((l) => l.id === TEST_LIST_ID)));
  const startedRecently = (c) => Boolean(c.started_at) && new Date(c.started_at) >= since;
  const sum = (rows) => rows.reduce((n, c) => n + (c.sent ?? 0), 0);
  const allBounces = bounceRows(bounces, all);
  const events = allBounces.filter((b) => new Date(b.created_at) >= since);

  const count = (response, field) => {
    const total = response?.data?.[field]?.totalCount;
    return !response?.errors?.length && Number.isInteger(total) ? total : null;
  };
  const replies = count(replyNotes, 'notes');
  const captured = count(captureNotes, 'notes');

  const kit = kitConnected
    ? kitCount(kitAccount, kitSignups, since)
    : { signups: null, status: 'not connected: no Konative Kit API key' };
  const kitFailed = kitConnected && kit.status !== 'ok';

  const today = localParts(at).day;
  const cadence = cadenceCampaigns(all);
  const rail = guardrail(cadence, allBounces, today);
  const nextDay = SEND_WEEKDAYS.includes(weekdayOf(today)) ? today : nextSendDay(today);
  const ramp = rampPhase(cadence.filter((c) => c.delivered), nextDay, rail.dropPhases);
  const untouched = subs.filter((s) => {
    const m = onList(s, SOURCE_LIST_ID);
    return m && m.subscription_status === 'confirmed' && s.status === 'enabled' && !inBatch(s, mailedBatches(cadence));
  }).length;

  const pulse = {
    since: since.toISOString(),
    sent24h: sum(real.filter(startedRecently)),
    sentTotal: sum(real),
    cadenceSentTotal: cadence.reduce((n, c) => n + c.sent, 0),
    bounced24h: events.filter((b) => b.type !== 'complaint').length,
    complaints24h: events.filter((b) => b.type === 'complaint').length,
    responded24h: replies,
    replyCaptureConnected: captured === null ? null : captured > 0,
    kitSignups24h: kit.signups,
    kitStatus: kit.status,
    upcoming: { nextSendDay: nextDay, phase: ramp.phase, dayCap: ramp.cap, untouched, paused: rail.paused },
  };
  const responded = replies === null ? 'unreadable' : `${replies}${pulse.replyCaptureConnected ? '' : ' (reply capture not connected yet)'}`;
  pulse.message = [
    `Sent (24h): ${pulse.sent24h}; all time: ${pulse.sentTotal}; cadence: ${pulse.cadenceSentTotal}`,
    `Responded (24h): ${responded}`,
    `New Kit signups (24h): ${kit.signups ?? kit.status}`,
    `Bounces: ${pulse.bounced24h}; complaints: ${pulse.complaints24h}`,
    `Next: ${nextDay}, phase ${ramp.phase}, up to ${ramp.cap}; ${untouched} not yet mailed${rail.paused ? '; PAUSED by guardrail' : ''}`,
  ].join('\n');
  // Quiet unless the last 24 hours had activity or something needs a person. Old sends do not count.
  const cadenceIds = new Set(cadence.map((c) => c.id));
  const cadenceSent24h = sum(all.filter((c) => cadenceIds.has(c.id) && startedRecently(c)));
  const repliesFailed = replies === null || captured === null;
  pulse.notify = kitFailed || repliesFailed || rail.paused || pulse.sent24h > 0 || cadenceSent24h > 0 ||
    pulse.bounced24h + pulse.complaints24h > 0 || replies > 0 || kit.signups > 0;
  const failed = [kitFailed && 'Kit', repliesFailed && 'reply'].filter(Boolean);
  pulse.title = failed.length ? `Konative pulse: ${failed.join(' and ')} read failed` : 'Konative morning pulse';
  pulse.priority = failed.length ? 4 : 2;
  return pulse;
}
