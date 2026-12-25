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
 * The import overwrites existing rows, and Listmonk's upsert then also resets the
 * list subscription to `confirmed`. So runSync reads Listmonk first and leaves out
 * anyone who unsubscribed from the target list or is blocklisted or disabled.
 */

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
  if (!EMAIL_RE.test(email)) throw new Error(`row ${index}: invalid email`);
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
    if (row.id) map.set(`id:${row.id}`, row.id);
  }
  return map;
}

const SUBSCRIBER_PAGE_SIZE = 50;

/**
 * Read every subscriber the API user can see, or only one list's when listId is given.
 * Pages until an empty page: Listmonk may cap per_page, and its `total` can come from a
 * cached view. Throws on any shape it does not recognise, so a caller never mistakes an
 * unreadable answer for "nobody opted out".
 *
 * @param {{ baseUrl: string, authHeader: string, listId?: number, fetchImpl?: typeof fetch }} opts
 * @returns {Promise<{ email: string, status: string, lists: { id: number, subscription_status?: string }[] }[]>}
 */
export async function fetchSubscribers({ baseUrl, authHeader, listId, fetchImpl = fetch }) {
  const byId = new Map();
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
    const data = /** @type {{ data?: { results?: unknown } }} */ (res.json)?.data;
    // A page past the end is `results: null` (an empty Go slice), not `[]`.
    const results = data && data.results === null ? [] : data?.results;
    if (!Array.isArray(results)) throw new Error('subscribers fetch returned no results array');
    if (results.length === 0) return [...byId.values()];

    const before = byId.size;
    for (const row of results) {
      const lists = row?.lists === null ? [] : row?.lists;
      if (!row?.id || !row.email || !row.status || !Array.isArray(lists)) {
        throw new Error('subscribers fetch returned a row without id, email, status or lists');
      }
      byId.set(row.id, { email: String(row.email).trim().toLowerCase(), status: row.status, lists });
    }
    if (byId.size === before) throw new Error('subscribers fetch did not advance to a new page');
  }
}

/** Subscription status of one subscriber on one list, or null when not on it. */
export function listSubscriptionStatus(subscriber, listId) {
  return subscriber.lists.find((l) => l.id === listId)?.subscription_status ?? null;
}

/** Why an existing subscriber must not be re-imported into the list, or null. */
export function optOutReason(subscriber, listId) {
  if (subscriber.status !== 'enabled') return `subscriber_${subscriber.status}`;
  if (listSubscriptionStatus(subscriber, listId) === 'unsubscribed') return 'unsubscribed';
  return null;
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
 * @param {{ baseUrl: string, authHeader: string, listId: number, subscribers: ReturnType<typeof validateRow>[], dryRun: boolean, batchSize?: number, pollIntervalMs?: number, maxPolls?: number, fetchImpl?: typeof fetch, overwrite?: boolean }} opts
 */
export async function upsertSubscribers(opts) {
  const {
    baseUrl,
    authHeader,
    listId,
    subscribers,
    dryRun,
    batchSize = 50,
    fetchImpl = fetch,
    overwrite = true,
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
      overwrite,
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
 * @param {{ manifestPath: string, apply: boolean, env?: NodeJS.ProcessEnv, fetchImpl?: typeof fetch }} opts
 */
export function resolveListId(slugToId, listSlug, fallbackListId) {
  const direct = slugToId.get(listSlug);
  if (direct) return direct;
  if (fallbackListId != null) {
    const byId = slugToId.get(`id:${fallbackListId}`);
    if (byId) return byId;
    return Number(fallbackListId);
  }
  return null;
}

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

  const listsRes = await apiJson(baseUrl, authHeader, '/api/lists?per_page=100', { method: 'GET' }, fetchImpl);
  if (!listsRes.ok) throw new Error(`lists fetch failed (${listsRes.status})`);
  const slugToId = listSlugIndex(listsRes.json);

  const dryRun = !opts.apply;
  const resolvedLists = [];
  for (const [listSlug, subs] of grouped) {
    const listId = resolveListId(slugToId, listSlug, opts.listSlugFallbackId);
    if (!listId) throw new Error(`list slug not found in Listmonk: ${listSlug}`);
    resolvedLists.push({ listId, subs });
  }

  const existing = new Map(
    (await fetchSubscribers({ baseUrl, authHeader, fetchImpl })).map((s) => [s.email, s]),
  );
  /** @type {{ email: string, listId: number, reason: string }[]} */
  const optedOut = [];
  const receipts = [];
  for (const { listId, subs: requested } of resolvedLists) {
    const subs = requested.filter((row) => {
      const known = existing.get(row.email);
      const reason = known ? optOutReason(known, listId) : null;
      if (reason) optedOut.push({ email: row.email, listId, reason });
      return !reason;
    });
    receipts.push(
      await upsertSubscribers({
        baseUrl,
        authHeader,
        listId,
        subscribers: subs,
        dryRun,
        batchSize,
        fetchImpl,
      }),
    );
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
