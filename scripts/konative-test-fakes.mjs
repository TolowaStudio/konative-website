/**
 * In-memory Twenty and Listmonk for the KON-56 script tests. No network, no real contacts.
 *
 * Listmonk follows the knadh/listmonk v5.1.0 source:
 * - upsert-subscriber: an import with overwrite resets the list subscription to the imported
 *   status; a blocklisted subscriber is attached as unsubscribed.
 * - update-subscriber-with-lists (PUT /api/subscribers/:id): `lists` replaces the whole set,
 *   confirmed and unsubscribed are kept, and preconfirm turns every other status on those
 *   lists into confirmed. Without preconfirm a double opt-in list emails the person.
 * - Reads are newest first, per_page is capped, a page past the end has `results: null`, and
 *   `total` is the current count.
 */

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

function parseCsv(text) {
  const rows = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { rows.at(-1).push(cell); cell = ''; }
    else if (ch === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); }
    else cell += ch;
  }
  rows.pop();
  const [header, ...data] = rows;
  return data.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

const SUPER_ADMIN = { id: 1, permissions: [] };

/**
 * @param {{ lists: { id: number, slug?: string, name?: string, optin?: string }[], dropOnImport?: (email: string) => boolean, maxPerPage?: number, userRole?: { id: number, permissions: string[] }, onRequest?: (method: string, url: URL, fake: object) => void }} opts
 *   onRequest runs before each request is answered: use it to change things mid-load
 */
export function createFakeListmonk({
  lists,
  dropOnImport = () => false,
  maxPerPage = 50,
  userRole = SUPER_ADMIN,
  onRequest = () => {},
}) {
  const subscribers = new Map();
  const imports = [];
  const requests = [];
  const optinEmails = [];
  let nextId = 1;

  const seed = (email, { status = 'enabled', on = {}, attribs = {}, name = '' } = {}) =>
    subscribers.set(email, { id: nextId++, email, name, status, attribs, on: { ...on } });
  const byId = (id) => [...subscribers.values()].find((s) => s.id === id);
  const view = (s) => ({
    id: s.id,
    email: s.email,
    name: s.name,
    status: s.status,
    attribs: s.attribs,
    lists: Object.entries(s.on).map(([id, status]) => ({
      ...lists.find((l) => l.id === Number(id)),
      id: Number(id),
      subscription_status: status,
    })),
  });

  const runImport = async (body) => {
    const params = JSON.parse(String(body.get('params')));
    const rows = parseCsv(await body.get('file').text());
    imports.push({ params, emails: rows.map((r) => r.email) });
    for (const row of rows) {
      if (dropOnImport(row.email)) continue;
      const attribs = JSON.parse(row.attributes);
      if (!subscribers.has(row.email)) seed(row.email, { attribs, name: row.name });
      const sub = subscribers.get(row.email);
      if (params.overwrite) Object.assign(sub, { attribs, name: row.name });
      for (const id of params.lists) {
        const status = sub.status === 'blocklisted' ? 'unsubscribed' : params.subscription_status;
        if (!(id in sub.on) || params.overwrite) sub.on[id] = status;
      }
    }
  };

  const updateSubscriber = (sub, req) => {
    if (req.email !== sub.email) {
      subscribers.delete(sub.email);
      subscribers.set(req.email, sub);
    }
    sub.email = req.email;
    if (req.name) sub.name = req.name;
    if (req.status) sub.status = req.status;
    sub.attribs = req.attribs ?? {};
    const fresh = req.preconfirm_subscriptions ? 'confirmed' : 'unconfirmed';
    const kept = (id) => (['confirmed', 'unsubscribed'].includes(sub.on[id]) ? sub.on[id] : fresh);
    sub.on = Object.fromEntries((req.lists ?? []).map((id) => [id, kept(id)]));
    if (!req.preconfirm_subscriptions) {
      const doubleOptin = lists.filter((l) => l.optin === 'double' && sub.on[l.id] === 'unconfirmed');
      if (doubleOptin.length) optinEmails.push(sub.email);
    }
  };

  const fake = { subscribers, imports, requests, optinEmails, seed };
  fake.fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    onRequest(method, u, fake);
    requests.push(`${method} ${u.pathname}`);
    const subscriberId = Number(u.pathname.match(/^\/api\/subscribers\/(\d+)$/)?.[1]);

    if (u.pathname === '/api/profile') return json({ data: { user_role: userRole } });
    if (u.pathname === '/api/lists') return json({ data: { results: lists } });
    if (u.pathname === '/api/import/subscribers') {
      if (method === 'POST') await runImport(init.body);
      return json({ data: { status: method === 'POST' ? 'importing' : 'finished' } });
    }
    if (subscriberId) {
      const sub = byId(subscriberId);
      if (!sub) return json({ message: 'Subscriber not found' }, 400);
      if (method === 'PUT') updateSubscriber(sub, JSON.parse(init.body));
      return json({ data: view(sub) });
    }
    if (u.pathname === '/api/subscribers/lists' && method === 'PUT') {
      const req = JSON.parse(init.body);
      if (req.action !== 'unsubscribe') throw new Error(`unexpected list action ${req.action}`);
      for (const sub of req.ids.map(byId)) {
        for (const id of req.target_list_ids) if (id in sub.on) sub.on[id] = 'unsubscribed';
      }
      return json({ data: true });
    }
    if (u.pathname === '/api/subscribers' && method === 'GET') {
      const listId = u.searchParams.get('list_id');
      const page = Number(u.searchParams.get('page') ?? 1);
      const perPage = Math.min(Number(u.searchParams.get('per_page') ?? 20), maxPerPage);
      const all = [...subscribers.values()].filter((s) => !listId || listId in s.on).sort((a, b) => b.id - a.id);
      const results = all.slice((page - 1) * perPage, page * perPage).map(view);
      return json({ data: { results: results.length ? results : null, total: all.length } });
    }
    throw new Error(`unexpected Listmonk call ${method} ${u.pathname}`);
  };
  return fake;
}

/** Values the fake accepts on Person.outreachStatus. DNC and BOUNCED are not live values. */
const OUTREACH_STATUS_ENUM = ['NOT_CONTACTED', 'QUEUED', 'OPTED_OUT'];

/**
 * Applies the suppression filter that was actually sent: a clause missing from the query
 * matches nobody, and an unknown enum value fails the whole query, as Twenty does.
 */
export function createFakeTwenty({ segmentPeople = [], companies = [], otherPeople = [], julyBulkPeople = [] }) {
  const queries = [];
  const page = (nodes) => ({
    totalCount: nodes.length,
    pageInfo: { hasNextPage: false },
    // Copies, so a later change in Twenty is only seen by asking again.
    edges: nodes.map((node) => ({ node: structuredClone(node) })),
  });

  const fetchImpl = async (_url, init) => {
    const { query } = JSON.parse(init.body);
    queries.push(query);
    if (query.includes('KonativeTribalBroadbandPeople')) return json({ data: { people: page(segmentPeople) } });
    if (query.includes('KonativeTribalBroadbandCompanies')) return json({ data: { companies: page(companies) } });
    if (query.includes('notes(')) {
      const targets = julyBulkPeople.map((p) => ({ node: { targetPerson: { id: p.id, emails: p.emails } } }));
      return json({ data: { notes: page([{ noteTargets: { edges: targets } }]) } });
    }

    const statuses = (query.match(/outreachStatus: \{ in: \[([^\]]*)\]/)?.[1] ?? '')
      .split(',').map((s) => s.trim()).filter(Boolean);
    const unknown = statuses.find((s) => !OUTREACH_STATUS_ENUM.includes(s));
    if (unknown) return json({ errors: [{ message: `Value "${unknown}" does not exist in enum` }] });
    const byDnc = query.includes('{ doNotContact: { eq: true } }');
    const byMailable = query.includes('{ mailable: { eq: false } }');
    return json({
      data: {
        people: page([...segmentPeople, ...otherPeople].filter((p) =>
          (byDnc && p.doNotContact === true) ||
          (byMailable && p.mailable === false) ||
          statuses.includes(p.outreachStatus))),
      },
    });
  };

  return { queries, fetchImpl };
}
