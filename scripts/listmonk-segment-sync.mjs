#!/usr/bin/env node
/**
 * Load Konative list segments into Listmonk (KON-53).
 *
 * Defaults to dry-run. Requires explicit --apply and human send gates elsewhere
 * before any live campaign.
 *
 * Env (from Phase/GSM on the operator host, never commit):
 *   LISTMONK_URL        e.g. https://listmonk.tolowastudio.com
 *   LISTMONK_USER       basic-auth user (listmonk-api-user)
 *   LISTMONK_PASSWORD   basic-auth password
 *
 * Manifest JSON: array of { email, name?, listSlug, attribs? }
 *
 * No write here can undo an unsubscribe, even one that arrives during the load:
 * - The import runs with `overwrite: false`. With `true`, Listmonk's upsert resets an
 *   existing list subscription to `confirmed`.
 * - An address already in Listmonk is updated with PUT /api/subscribers/{id}, which keeps
 *   an existing `unsubscribed`.
 * What counts as an opt-out is decided in konative-opt-out-rule.mjs.
 * Checked against the Listmonk v5.1.0 and v6.2.0 source.
 */

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

import { indexOptOuts, optOutReason, onlyThisAddress } from './konative-opt-out-rule.mjs';

const EMAIL_RE = /^[^\s@,;:<>()[\]\\"]+@[^\s@,;:<>()[\]\\"]+\.[^\s@,;:<>()[\]\\"]+$/;

/** A plain address Listmonk will accept: no display name, separator or stray dot. */
export function isEmailAddress(value) {
  const email = String(value ?? '');
  return EMAIL_RE.test(email) && !/^\.|\.\.|\.@|@\.|\.$/.test(email);
}

export function parseArgs(argv = process.argv.slice(2)) {
  const out = { manifest: null, apply: false, batchSize: 50 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') out.apply = true;
    else if (a === '--manifest') out.manifest = argv[++i];
    else if (a === '--batch-size') out.batchSize = Number(argv[++i]);
    else if (a === '-h' || a === '--help') out.help = true;
    else throw new Error(`unknown arg: ${a}`);
  }
  return out;
}

export function loadManifest(path) {
  const raw = readFileSync(path, 'utf8');
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows)) throw new Error('manifest must be a JSON array');
  return rows;
}

export function validateRow(row, index) {
  const email = String(row?.email ?? '').trim().toLowerCase();
  if (!isEmailAddress(email)) throw new Error(`row ${index}: invalid email`);
  const listSlug = String(row?.listSlug ?? '').trim();
  if (!listSlug) throw new Error(`row ${index}: listSlug required`);
  const name = row?.name == null ? '' : String(row.name).trim();
  return { email, listSlug, name, attribs: row.attribs ?? {} };
}

/** @param {ReturnType<typeof validateRow>[]} rows */
export function groupByList(rows) {
  /** @type {Map<string, ReturnType<typeof validateRow>[]>} */
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.listSlug)) map.set(row.listSlug, []);
    map.get(row.listSlug).push(row);
  }
  return map;
}

export function basicAuthHeader(user, password) {
  return `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;
}

/** @typedef {{ ok: boolean, status: number, json: unknown }} ApiResponse */

/**
 * @param {string} baseUrl
 * @param {string} authHeader
 * @param {string} path
 * @param {RequestInit} init
 * @param {(url: string, init: RequestInit) => Promise<{ status: number, json: () => Promise<unknown> }>} [fetchImpl]
 */
export async function apiJson(baseUrl, authHeader, path, init, fetchImpl = fetch) {
  const url = `${baseUrl.replace(/\/$/, '')}${path}`;
  const res = await fetchImpl(url, {
    ...init,
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  let json = null;
  try {
    json = await res.json();
  } catch (err) {
    console.error(`listmonk API: non-JSON body from ${path} (${res.status}): ${err.message}`);
    json = null;
  }
  const ok = typeof res.ok === 'boolean' ? res.ok : res.status >= 200 && res.status < 300;
  return { ok, status: res.status, json };
}

/**
 * @param {string} baseUrl
 * @param {string} authHeader
 * @param {string} path
 * @param {FormData} form
 * @param {(url: string, init: RequestInit) => Promise<{ status: number, json: () => Promise<unknown> }>} [fetchImpl]
 */
export async function apiMultipart(baseUrl, authHeader, path, form, fetchImpl = fetch) {
  const url = `${baseUrl.replace(/\/$/, '')}${path}`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { Authorization: authHeader },
    body: form,
  });
  let json = null;
  try {
    json = await res.json();
  } catch (err) {
    console.error(`listmonk API: non-JSON body from ${path} (${res.status}): ${err.message}`);
    json = null;
  }
  const ok = typeof res.ok === 'boolean' ? res.ok : res.status >= 200 && res.status < 300;
  return { ok, status: res.status, json };
}

const csvEscape = (value) => {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
};

/** @param {ReturnType<typeof validateRow>[]} subscribers */
export function subscribersToImportCsv(subscribers) {
  const lines = ['email,name,status,attributes'];
  for (const sub of subscribers) {
    const attribs = JSON.stringify(sub.attribs ?? {});
    lines.push(
      [csvEscape(sub.email), csvEscape(sub.name || sub.email), 'enabled', csvEscape(attribs)].join(
        ',',
      ),
    );
  }
  return `${lines.join('\n')}\n`;
}

/** @param {unknown} payload */
export function listSlugIndex(payload) {
  const data = /** @type {{ data?: { results?: { id: number, slug?: string, name?: string }[] } } }} */ (payload);
  const results = data?.data?.results ?? [];
  /** @type {Map<string, number>} */
  const map = new Map();
  for (const row of results) {
    if (row.slug && row.id) map.set(String(row.slug), row.id);
    if (row.name && row.id) map.set(String(row.name), row.id);
  }
  return map;
}

const SUBSCRIBER_PAGE_SIZE = 50;
const MAX_READS = 3;
/** Listmonk's built-in super admin role, which has every permission. */
const SUPER_ADMIN_ROLE_ID = 1;

/** @typedef {{ id: number, email: string, name: string, status: string, attribs: Record<string, unknown>, lists: { id: number, subscription_status?: string }[] }} Subscriber */

/** @returns {Subscriber} */
function parseSubscriber(row) {
  const lists = row?.lists === null ? [] : row?.lists;
  if (!row?.id || !row.email || !row.status || !Array.isArray(lists)) {
    throw new Error('subscribers fetch returned a row without id, email, status or lists');
  }
  return {
    id: row.id,
    email: String(row.email).trim().toLowerCase(),
    name: row.name ?? '',
    status: row.status,
    attribs: row.attribs ?? {},
    lists,
  };
}

/** One pass over every page. `complete` is false when the rows may not be the whole set. */
async function readSubscriberPages({ baseUrl, authHeader, listId, fetchImpl }) {
  const byId = new Map();
  const totals = new Set();
  const listFilter = listId == null ? '' : `list_id=${listId}&`;
  for (let page = 1; ; page++) {
    const res = await apiJson(
      baseUrl,
      authHeader,
      `/api/subscribers?${listFilter}page=${page}&per_page=${SUBSCRIBER_PAGE_SIZE}`,
      { method: 'GET' },
      fetchImpl,
    );
    if (!res.ok) throw new Error(`subscribers fetch failed (${res.status})`);
    const data = /** @type {{ data?: { results?: unknown, total?: unknown } }} */ (res.json)?.data;
    // A page past the end is `results: null` (an empty Go slice), not `[]`.
    const results = data && data.results === null ? [] : data?.results;
    if (!Array.isArray(results)) throw new Error('subscribers fetch returned no results array');
    if (!Number.isInteger(data.total)) throw new Error('subscribers fetch returned no total');
    totals.add(data.total);
    if (results.length === 0) {
      // A subscriber deleted between pages shifts the rest, so the next page skips someone.
      // The total then changes, or is higher than the rows read.
      return { subscribers: [...byId.values()], complete: totals.size === 1 && byId.size >= data.total };
    }

    const before = byId.size;
    for (const row of results) byId.set(row?.id, parseSubscriber(row));
    if (byId.size === before) throw new Error('subscribers fetch did not advance to a new page');
  }
}

/**
 * Read every subscriber, or only one list's when listId is given. Reads again when the set
 * changed while paging. Throws on a short read or any shape it does not recognise, so a
 * caller never mistakes an unreadable answer for "nobody opted out".
 *
 * @param {{ baseUrl: string, authHeader: string, listId?: number, fetchImpl?: typeof fetch }} opts
 * @returns {Promise<Subscriber[]>}
 */
export async function fetchSubscribers({ baseUrl, authHeader, listId, fetchImpl = fetch }) {
  for (let attempt = 1; attempt <= MAX_READS; attempt++) {
    const { subscribers, complete } = await readSubscriberPages({ baseUrl, authHeader, listId, fetchImpl });
    if (complete) return subscribers;
  }
  throw new Error(
    `subscribers fetch was incomplete ${MAX_READS} times: the rows read do not match Listmonk's total. ` +
      'Run again when nothing else is changing subscribers',
  );
}

/** Subscription status of one subscriber on one list, or null when not on it. */
export function listSubscriptionStatus(subscriber, listId) {
  return subscriber.lists.find((l) => l.id === listId)?.subscription_status ?? null;
}

/**
 * Would a campaign to this list reach them? Not the same as "has not opted out": someone who
 * left another list is still mailed by this one until they are unsubscribed here too.
 */
export function isMailableOnList(subscriber, listId) {
  const status = listSubscriptionStatus(subscriber, listId);
  return subscriber.status === 'enabled' && status !== null && status !== 'unsubscribed';
}

/**
 * Read all lists, after checking that the API user has rights over every list and subscriber.
 * Without them Listmonk hides other lists' opt-outs, and on v5 an update silently drops the
 * person from each list the user cannot manage.
 *
 * @returns {Promise<{ data: { results: { id: number, name?: string, slug?: string }[] } }>}
 */
export async function readLists({ baseUrl, authHeader, fetchImpl = fetch }) {
  const profile = await apiJson(baseUrl, authHeader, '/api/profile', { method: 'GET' }, fetchImpl);
  if (!profile.ok) throw new Error(`Listmonk API user check failed (${profile.status})`);
  const role = /** @type {any} */ (profile.json)?.data?.user_role;
  const permissions = role?.permissions ?? [];
  const lacks = ['subscribers:get_all', 'lists:manage_all'].filter((p) => !permissions.includes(p));
  if (role?.id !== SUPER_ADMIN_ROLE_ID && lacks.length > 0) {
    throw new Error(`the Listmonk API user cannot see every opt-out: its role lacks ${lacks.join(' and ')}`);
  }
  // `minimal` returns every list; the normal query is capped at 50 a page.
  const lists = await apiJson(baseUrl, authHeader, '/api/lists?minimal=true', { method: 'GET' }, fetchImpl);
  if (!lists.ok) throw new Error(`lists fetch failed (${lists.status})`);
  return /** @type {any} */ (lists.json);
}

/** The configured list id, only if that list really has the configured name on this server. */
export function resolveConfiguredList(listsPayload, { listId, listName }) {
  const list = (listsPayload?.data?.results ?? []).find((l) => l.id === listId);
  if (!list) throw new Error(`this Listmonk has no list ${listId} (expected "${listName}")`);
  if (String(list.name ?? '').trim() !== listName) {
    throw new Error(`list ${listId} on this Listmonk is "${list.name}", not "${listName}"; nothing was changed`);
  }
  return list.id;
}

/**
 * Unsubscribe from `listId` everyone a campaign to it would still reach although they opted
 * out: in Twenty (`suppression`) or in Listmonk under the opt-out rule. It only ever
 * unsubscribes. With apply false it reports who it would unsubscribe.
 *
 * @param {{ baseUrl: string, authHeader: string, listId: number, suppression: { emails: Set<string>, personIds: Set<string> }, addressesFor?: import('./konative-opt-out-rule.mjs').AddressesFor, apply: boolean, fetchImpl?: typeof fetch }} opts
 * @returns {Promise<{ email: string, reason: string }[]>}
 */
export async function unsubscribeOptOuts({ baseUrl, authHeader, listId, suppression, addressesFor = onlyThisAddress, apply, fetchImpl = fetch }) {
  const subscribers = await fetchSubscribers({ baseUrl, authHeader, fetchImpl });
  const listmonkOptOut = indexOptOuts(subscribers, listId, addressesFor);
  const found = [];
  for (const s of subscribers) {
    if (!isMailableOnList(s, listId)) continue;
    const personId = s.attribs.twenty_person_id;
    const inTwenty =
      suppression.personIds.has(personId) ||
      addressesFor({ email: s.email, personId }).some((email) => suppression.emails.has(email));
    const reason = inTwenty ? 'twenty_suppression' : listmonkOptOut({ email: s.email, personId });
    if (reason) found.push({ id: s.id, email: s.email, reason });
  }
  if (apply && found.length > 0) {
    const res = await apiJson(
      baseUrl,
      authHeader,
      '/api/subscribers/lists',
      {
        method: 'PUT',
        body: JSON.stringify({ ids: found.map((f) => f.id), action: 'unsubscribe', target_list_ids: [listId] }),
      },
      fetchImpl,
    );
    if (!res.ok) throw new Error(`unsubscribing ${found.length} opted-out contacts from list ${listId} failed (${res.status})`);
  }
  return found.map(({ email, reason }) => ({ email, reason }));
}

/**
 * Refresh people who are already in Listmonk and put them on the list, keeping every
 * subscription status they have. Each is read again just before its update.
 *
 * @param {{ baseUrl: string, authHeader: string, listId: number, rows: { id: number, row: ReturnType<typeof validateRow> }[], fetchImpl?: typeof fetch }} opts
 * @returns {Promise<{ updated: number, optedOut: { email: string, reason: string }[], pendingElsewhere: ReturnType<typeof validateRow>[] }>}
 *   pendingElsewhere: not updated, because the update would confirm an opt-in they have not
 *   answered on another list. The import can still add them to this one.
 */
export async function updateExistingSubscribers({ baseUrl, authHeader, listId, rows, fetchImpl = fetch }) {
  const optedOut = [];
  const pendingElsewhere = [];
  let updated = 0;
  for (const { id, row } of rows) {
    const read = await apiJson(baseUrl, authHeader, `/api/subscribers/${id}`, { method: 'GET' }, fetchImpl);
    if (!read.ok) throw new Error(`reading subscriber ${id} failed (${read.status})`);
    const current = parseSubscriber(/** @type {any} */ (read.json)?.data);
    const reason = optOutReason(current, listId);
    if (reason) {
      optedOut.push({ email: row.email, reason });
      continue;
    }
    if (current.lists.some((l) => l.id !== listId && l.subscription_status === 'unconfirmed')) {
      pendingElsewhere.push(row);
      continue;
    }
    const res = await apiJson(
      baseUrl,
      authHeader,
      `/api/subscribers/${id}`,
      {
        method: 'PUT',
        // No `status`: Listmonk keeps the current one. `lists` replaces the whole set, so it
        // names every list they are on. Without preconfirm, a double opt-in list would email them.
        body: JSON.stringify({
          email: current.email,
          name: row.name || current.name,
          attribs: { ...current.attribs, ...row.attribs },
          lists: [...new Set([...current.lists.map((l) => l.id), listId])],
          preconfirm_subscriptions: true,
        }),
      },
      fetchImpl,
    );
    if (!res.ok) throw new Error(`updating subscriber ${id} failed (${res.status})`);
    updated += 1;
  }
  return { updated, optedOut, pendingElsewhere };
}

/**
 * @param {{ baseUrl: string, authHeader: string, fetchImpl: typeof fetch, pollIntervalMs: number, maxPolls: number }} opts
 */
export async function waitForImportFinish({
  baseUrl,
  authHeader,
  fetchImpl,
  pollIntervalMs,
  maxPolls,
}) {
  for (let i = 0; i < maxPolls; i++) {
    const statusRes = await apiJson(
      baseUrl,
      authHeader,
      '/api/import/subscribers',
      { method: 'GET' },
      fetchImpl,
    );
    if (!statusRes.ok) {
      throw new Error(`import status check failed (${statusRes.status})`);
    }
    const status = /** @type {{ data?: { status?: string } }} */ (statusRes.json)?.data?.status;
    if (status === 'finished' || status === 'none' || status === undefined) return;
    if (status === 'failed') {
      throw new Error(`import job failed: ${JSON.stringify(statusRes.json)}`);
    }
    if (pollIntervalMs > 0) {
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
  }
  throw new Error(`import job did not finish after ${maxPolls} polls`);
}

/**
 * Import new addresses as `confirmed`. `overwrite: false` means an address that turns out to
 * exist keeps its name, attributes and any status it already has on the list.
 *
 * @param {{ baseUrl: string, authHeader: string, listId: number, subscribers: ReturnType<typeof validateRow>[], dryRun: boolean, batchSize?: number, pollIntervalMs?: number, maxPolls?: number, fetchImpl?: typeof fetch }} opts
 */
export async function importNewSubscribers(opts) {
  const {
    baseUrl,
    authHeader,
    listId,
    subscribers,
    dryRun,
    batchSize = 50,
    fetchImpl = fetch,
  } = opts;
  const planned = subscribers.map((s) => ({
    email: s.email,
    name: s.name || s.email,
    lists: [listId],
    status: 'enabled',
    attribs: s.attribs,
  }));

  if (dryRun) {
    return { dryRun: true, count: planned.length, listId, batches: 0 };
  }

  const size = Math.max(1, batchSize);
  const pollIntervalMs = opts.pollIntervalMs ?? 250;
  const maxPolls = opts.maxPolls ?? 120;
  const results = [];
  for (let offset = 0; offset < planned.length; offset += size) {
    const batch = planned.slice(offset, offset + size);
    const csv = subscribersToImportCsv(batch);
    const params = JSON.stringify({
      mode: 'subscribe',
      subscription_status: 'confirmed',
      delim: ',',
      lists: [listId],
      overwrite: false,
    });
    const form = new FormData();
    form.append('params', params);
    form.append('file', new Blob([csv], { type: 'text/csv' }), 'subscribers.csv');

    const res = await apiMultipart(
      baseUrl,
      authHeader,
      '/api/import/subscribers',
      form,
      fetchImpl,
    );
    if (!res.ok) {
      throw new Error(`import failed (${res.status}): ${JSON.stringify(res.json)}`);
    }
    await waitForImportFinish({ baseUrl, authHeader, fetchImpl, pollIntervalMs, maxPolls });
    results.push(res.json);
  }

  return {
    dryRun: false,
    count: planned.length,
    listId,
    batches: results.length,
    result: results.length === 1 ? results[0] : results,
  };
}

/**
 * @param {{ manifestPath: string, apply: boolean, batchSize?: number, env?: NodeJS.ProcessEnv, fetchImpl?: typeof fetch, listIds?: Map<string, number>, addressesFor?: import('./konative-opt-out-rule.mjs').AddressesFor }} opts
 *   listIds: list ids the caller has already resolved and checked, by listSlug
 *   addressesFor: every address of a row's Twenty person (see createAddressBook)
 */
export async function runSync(opts) {
  const env = opts.env ?? process.env;
  const batchSize = opts.batchSize ?? 50;
  const baseUrl = env.LISTMONK_URL?.trim();
  const user = env.LISTMONK_USER?.trim();
  const password = env.LISTMONK_PASSWORD?.trim();
  if (!baseUrl || !user || !password) {
    throw new Error('LISTMONK_URL, LISTMONK_USER, and LISTMONK_PASSWORD must be set');
  }

  const raw = loadManifest(opts.manifestPath).map((row, i) => validateRow(row, i));
  const grouped = groupByList(raw);
  const authHeader = basicAuthHeader(user, password);
  const fetchImpl = opts.fetchImpl ?? fetch;

  const slugToId = listSlugIndex(await readLists({ baseUrl, authHeader, fetchImpl }));

  const dryRun = !opts.apply;
  const resolvedLists = [];
  for (const [listSlug, subs] of grouped) {
    const listId = opts.listIds?.get(listSlug) ?? slugToId.get(listSlug);
    if (!listId) throw new Error(`list slug not found in Listmonk: ${listSlug}`);
    resolvedLists.push({ listId, subs });
  }

  const existing = await fetchSubscribers({ baseUrl, authHeader, fetchImpl });
  const idByEmail = new Map(existing.map((s) => [s.email, s.id]));
  /** @type {{ email: string, listId: number, reason: string }[]} */
  const optedOut = [];
  const receipts = [];
  for (const { listId, subs } of resolvedLists) {
    const listmonkOptOut = indexOptOuts(existing, listId, opts.addressesFor);
    const known = [];
    const toImport = [];
    for (const row of subs) {
      const reason = listmonkOptOut({ email: row.email, personId: row.attribs.twenty_person_id });
      if (reason) optedOut.push({ email: row.email, listId, reason });
      else if (idByEmail.has(row.email)) known.push({ id: idByEmail.get(row.email), row });
      else toImport.push(row);
    }
    let updated = 0;
    let notRefreshed = 0;
    if (!dryRun) {
      const result = await updateExistingSubscribers({ baseUrl, authHeader, listId, rows: known, fetchImpl });
      updated = result.updated;
      notRefreshed = result.pendingElsewhere.length;
      optedOut.push(...result.optedOut.map((o) => ({ ...o, listId })));
      toImport.push(...result.pendingElsewhere);
    }
    const imported = await importNewSubscribers({
      baseUrl,
      authHeader,
      listId,
      subscribers: toImport,
      dryRun,
      batchSize,
      fetchImpl,
    });
    receipts.push({ ...imported, existing: known.length, updated, notRefreshed });
  }

  return {
    manifest: basename(opts.manifestPath),
    dryRun,
    lists: [...grouped.keys()],
    totalRows: raw.length,
    receipts,
    optedOut,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = parseArgs();
    if (args.help || !args.manifest) {
      console.log(`Usage: node scripts/listmonk-segment-sync.mjs --manifest <path> [--apply]`);
      process.exitCode = args.help ? 0 : 2;
    } else {
      const { optedOut, ...summary } = await runSync({
        manifestPath: args.manifest,
        apply: args.apply,
        batchSize: args.batchSize,
      });
      console.log(JSON.stringify({ ...summary, optedOutExcluded: optedOut.length }, null, 2));
    }
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
