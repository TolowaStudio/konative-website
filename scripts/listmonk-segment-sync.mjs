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
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json };
}

/** @param {unknown} payload */
export function listSlugIndex(payload) {
  const data = /** @type {{ data?: { results?: { id: number, slug?: string, name?: string }[] } } }} */ (payload);
  const results = data?.data?.results ?? [];
  /** @type {Map<string, number>} */
  const map = new Map();
  for (const row of results) {
    const slug = row.slug ?? row.name;
    if (slug && row.id) map.set(String(slug), row.id);
  }
  return map;
}

/**
 * @param {{ baseUrl: string, authHeader: string, listId: number, subscribers: ReturnType<typeof validateRow>[], dryRun: boolean, fetchImpl?: typeof fetch }} opts
 */
export async function upsertSubscribers(opts) {
  const { baseUrl, authHeader, listId, subscribers, dryRun, fetchImpl = fetch } = opts;
  const planned = subscribers.map((s) => ({
    email: s.email,
    name: s.name || s.email,
    lists: [listId],
    status: 'enabled',
    attribs: s.attribs,
  }));

  if (dryRun) {
    return { dryRun: true, count: planned.length, listId };
  }

  const body = JSON.stringify({ subscribers: planned, overwrite: true });
  const res = await apiJson(
    baseUrl,
    authHeader,
    '/api/import/subscribers',
    { method: 'POST', body },
    fetchImpl,
  );
  if (!res.ok) {
    throw new Error(`import failed (${res.status}): ${JSON.stringify(res.json)}`);
  }
  return { dryRun: false, count: planned.length, listId, result: res.json };
}

/**
 * @param {{ manifestPath: string, apply: boolean, env?: NodeJS.ProcessEnv, fetchImpl?: typeof fetch }} opts
 */
export async function runSync(opts) {
  const env = opts.env ?? process.env;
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

  const listsRes = await apiJson(baseUrl, authHeader, '/api/lists', { method: 'GET' }, fetchImpl);
  if (!listsRes.ok) throw new Error(`lists fetch failed (${listsRes.status})`);
  const slugToId = listSlugIndex(listsRes.json);

  const dryRun = !opts.apply;
  const receipts = [];

  for (const [listSlug, subs] of grouped) {
    const listId = slugToId.get(listSlug);
    if (!listId) throw new Error(`list slug not found in Listmonk: ${listSlug}`);
    receipts.push(
      await upsertSubscribers({
        baseUrl,
        authHeader,
        listId,
        subscribers: subs,
        dryRun,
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
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = parseArgs();
    if (args.help || !args.manifest) {
      console.log(`Usage: node scripts/listmonk-segment-sync.mjs --manifest <path> [--apply]`);
      process.exitCode = args.help ? 0 : 2;
    } else {
      const summary = await runSync({ manifestPath: args.manifest, apply: args.apply });
      console.log(JSON.stringify(summary, null, 2));
    }
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}