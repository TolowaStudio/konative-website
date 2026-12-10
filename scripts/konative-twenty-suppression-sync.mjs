#!/usr/bin/env node

/**
 * Mark Konative suppression rows in Twenty (K-09 / KON-47).
 *
 * Single source of truth for outreach: Twenty `people` with `doNotContact` or
 * `outreachStatus` in DNC / OPTED_OUT / BOUNCED. Import opt-outs, bounces,
 * do-not-contact rows, and TOL-3553 July 2026 bulk recipients from a JSON file.
 *
 * Default: dry-run (prints planned updates, sends nothing).
 *   --apply --output-dir ~/konative-private/suppression-sync
 *     writes undo.json (prior field values) then applies updates.
 *
 * Input JSON: `{ "records": [ { "email": "a@b.com", "mark": "OPTED_OUT"|"BOUNCED"|"DNC", "source": "mailgun"|"ghost"|"tol-3553"|"manual" } ] }`
 *
 * Requires TWENTY_API_URL and TWENTY_API_TOKEN (or TWENTY_API_KEY). No sends.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TOOL_VERSION = 'konative-twenty-suppression-sync-v0.1.0';
export const ALLOWED_MARKS = Object.freeze(['DNC', 'OPTED_OUT', 'BOUNCED']);

const normEmail = (v) => String(v ?? '').trim().toLowerCase();

export function validateInput(doc) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.records)) {
    throw new Error('Input must be { "records": [ { "email", "mark", "source" } ] }');
  }
  const out = [];
  for (const row of doc.records) {
    const email = normEmail(row?.email);
    const mark = String(row?.mark ?? '').trim().toUpperCase();
    const source = String(row?.source ?? 'manual').trim();
    if (!email || !email.includes('@')) throw new Error(`Invalid email in record: ${JSON.stringify(row)}`);
    if (!ALLOWED_MARKS.includes(mark)) throw new Error(`Invalid mark "${row?.mark}" for ${email}`);
    out.push({ email, mark, source });
  }
  return out;
}

export function planUpdates(records, peopleByEmail) {
  const planned = [];
  const missing = [];
  for (const rec of records) {
    const person = peopleByEmail.get(rec.email);
    if (!person) {
      missing.push(rec.email);
      continue;
    }
    const prior = {
      doNotContact: person.doNotContact === true,
      outreachStatus: person.outreachStatus ?? null,
    };
    const next = {
      doNotContact: true,
      outreachStatus: rec.mark,
    };
    if (prior.doNotContact === next.doNotContact && String(prior.outreachStatus).toUpperCase() === rec.mark) {
      continue;
    }
    planned.push({
      id: person.id,
      email: rec.email,
      source: rec.source,
      prior,
      next,
    });
  }
  return { planned, missing };
}

export async function fetchGraphql(baseUrl, token, query, variables = {}, fetchImpl = fetch) {
  const res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/graphql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors?.length) {
    const msg = body.errors?.map((e) => e.message).join('; ') || `HTTP ${res.status}`;
    throw new Error(`Twenty GraphQL error: ${msg}`);
  }
  return body.data;
}

const PEOPLE_PAGE = `
  query SuppressionSyncPeople($after: String) {
    people(first: 200, after: $after) {
      pageInfo { hasNextPage endCursor }
      edges { node { id doNotContact outreachStatus emails { primaryEmail additionalEmails } } }
    }
  }`;

export async function loadAllPeople(env, fetchImpl = fetch) {
  const token = (env.TWENTY_API_TOKEN || env.TWENTY_API_KEY || '').trim();
  const base = (env.TWENTY_API_URL || '').trim();
  if (!token || !base) throw new Error('TWENTY_API_URL and TWENTY_API_TOKEN are required');

  const gql = (query, variables) => fetchGraphql(base, token, query, variables, fetchImpl);

  const byEmail = new Map();
  let after = null;
  for (let page = 0; page < 200; page++) {
    const data = await gql(PEOPLE_PAGE, { after });
    const people = data?.people;
    for (const edge of people?.edges ?? []) {
      const node = edge?.node;
      if (!node?.id) continue;
      const addrs = [node.emails?.primaryEmail, ...(node.emails?.additionalEmails ?? [])];
      for (const a of addrs) {
        const e = normEmail(a);
        if (e) byEmail.set(e, node);
      }
    }
    if (!people?.pageInfo?.hasNextPage) break;
    after = people.pageInfo.endCursor;
    if (!after) break;
  }
  return byEmail;
}

const UPDATE_PERSON = `
  mutation SuppressionSyncUpdate($id: ID!, $data: PersonUpdateInput!) {
    updatePerson(id: $id, data: $data) { id doNotContact outreachStatus }
  }`;

export async function applyPlan(env, planned, fetchImpl = fetch) {
  const token = (env.TWENTY_API_TOKEN || env.TWENTY_API_KEY || '').trim();
  const base = (env.TWENTY_API_URL || '').trim();
  const gql = (query, variables) => fetchGraphql(base, token, query, variables, fetchImpl);
  const applied = [];
  for (const item of planned) {
    await gql(UPDATE_PERSON, { id: item.id, data: item.next });
    applied.push(item);
  }
  return applied;
}

function findRepoRoot(start) {
  let current = resolve(start);
  while (true) {
    if (existsSync(resolve(current, '.git'))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function assertOutputOutsideRepo(outputDir, repoRoot) {
  const output = resolve(outputDir);
  const repo = resolve(repoRoot);
  const rel = relative(repo, output);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error(`Refusing to write undo receipts inside Git repository: ${output}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const inputIdx = args.indexOf('--input');
  const outIdx = args.indexOf('--output-dir');
  if (inputIdx < 0 || !args[inputIdx + 1]) {
    console.error('Usage: node scripts/konative-twenty-suppression-sync.mjs --input suppressions.json [--apply] [--output-dir ~/path]');
    process.exit(1);
  }
  const inputPath = resolve(args[inputIdx + 1]);
  const doc = JSON.parse(readFileSync(inputPath, 'utf8'));
  const records = validateInput(doc);

  const peopleByEmail = await loadAllPeople(process.env);
  const { planned, missing } = planUpdates(records, peopleByEmail);

  console.log(JSON.stringify({ tool: TOOL_VERSION, dryRun: !apply, planned: planned.length, missing }, null, 2));
  for (const p of planned) {
    console.log(`  ${p.email} → doNotContact + outreachStatus=${p.next.outreachStatus} (${p.source})`);
  }
  if (missing.length) {
    console.warn(`No Twenty person for ${missing.length} email(s): ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''}`);
  }

  if (!apply) return;

  const repoRoot = findRepoRoot(dirname(fileURLToPath(import.meta.url))) ?? process.cwd();
  const outputDir = outIdx >= 0 ? resolve(args[outIdx + 1]) : resolve(process.env.HOME || '', 'konative-private/suppression-sync');
  assertOutputOutsideRepo(outputDir, repoRoot);
  mkdirSync(outputDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const undoPath = resolve(outputDir, `undo-${stamp}.json`);
  writeFileSync(undoPath, JSON.stringify({ tool: TOOL_VERSION, planned }, null, 2), { mode: 0o600 });
  chmodSync(undoPath, 0o600);

  const applied = await applyPlan(process.env, planned);
  console.log(`Applied ${applied.length} update(s). Undo: ${undoPath}`);
}

if (import.meta.url === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}