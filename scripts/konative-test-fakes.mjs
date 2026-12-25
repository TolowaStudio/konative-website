/**
 * In-memory Twenty and Listmonk for the KON-56 script tests. No network, no real contacts.
 *
 * Listmonk follows knadh/listmonk v5.1 `queries.sql` (upsert-subscriber): an import with
 * overwrite resets the list subscription to the imported status, a blocklisted subscriber is
 * attached as unsubscribed, per_page is capped, and a page past the end has `results: null`.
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

/**
 * @param {{ lists: { id: number, slug?: string, name?: string }[], dropOnImport?: (email: string) => boolean, maxPerPage?: number }} opts
 */
export function createFakeListmonk({ lists, dropOnImport = () => false, maxPerPage = 50 }) {
  const subscribers = new Map();
  const imports = [];

  const seed = (email, { status = 'enabled', on = {}, attribs = {} } = {}) =>
    subscribers.set(email, { id: subscribers.size + 1, email, status, attribs, on: { ...on } });

  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname === '/api/import/subscribers' && init.method === 'POST') {
      const params = JSON.parse(String(init.body.get('params')));
      const rows = parseCsv(await init.body.get('file').text());
      imports.push({ params, emails: rows.map((r) => r.email) });
      for (const row of rows) {
        if (dropOnImport(row.email)) continue;
        if (!subscribers.has(row.email)) seed(row.email, { attribs: JSON.parse(row.attributes) });
        const sub = subscribers.get(row.email);
        if (params.overwrite) sub.attribs = JSON.parse(row.attributes);
        for (const id of params.lists) {
          const status = sub.status === 'blocklisted' ? 'unsubscribed' : params.subscription_status;
          if (!(id in sub.on) || params.overwrite) sub.on[id] = status;
        }
      }
      return json({ data: { status: 'importing' } });
    }
    if (u.pathname === '/api/import/subscribers') return json({ data: { status: 'finished' } });
    if (u.pathname === '/api/lists') return json({ data: { results: lists } });
    if (u.pathname === '/api/subscribers') {
      const listId = u.searchParams.get('list_id');
      const page = Number(u.searchParams.get('page') ?? 1);
      const perPage = Math.min(Number(u.searchParams.get('per_page') ?? 20), maxPerPage);
      const all = [...subscribers.values()].filter((s) => !listId || listId in s.on);
      const results = all.slice((page - 1) * perPage, page * perPage).map((s) => ({
        id: s.id,
        email: s.email,
        status: s.status,
        lists: Object.entries(s.on).map(([id, status]) => ({ id: Number(id), subscription_status: status })),
      }));
      return json({ data: { results: results.length ? results : null, total: all.length } });
    }
    throw new Error(`unexpected Listmonk call ${init.method ?? 'GET'} ${u.pathname}`);
  };

  return { subscribers, imports, seed, fetchImpl };
}

/** Values the fake accepts on Person.outreachStatus. DNC and BOUNCED are not live values. */
const OUTREACH_STATUS_ENUM = ['NOT_CONTACTED', 'QUEUED', 'OPTED_OUT'];

/**
 * Applies the suppression filter that was actually sent: a clause missing from the query
 * matches nobody, and an unknown enum value fails the whole query, as Twenty does.
 */
export function createFakeTwenty({ segmentPeople = [], companies = [], otherPeople = [] }) {
  const queries = [];
  const page = (nodes) => ({
    totalCount: nodes.length,
    pageInfo: { hasNextPage: false },
    edges: nodes.map((node) => ({ node })),
  });

  const fetchImpl = async (_url, init) => {
    const { query } = JSON.parse(init.body);
    queries.push(query);
    if (query.includes('KonativeTribalBroadbandPeople')) return json({ data: { people: page(segmentPeople) } });
    if (query.includes('KonativeTribalBroadbandCompanies')) return json({ data: { companies: page(companies) } });
    if (query.includes('notes(')) return json({ data: { notes: page([]) } });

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
