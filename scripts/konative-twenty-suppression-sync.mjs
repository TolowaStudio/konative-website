#!/usr/bin/env node

/**
 * Mark Konative suppression rows in Twenty (K-09 / KON-47).
 *
 * One source of truth: Twenty `people` with `doNotContact` or `outreachStatus`
 * in DNC / OPTED_OUT / BOUNCED. Opt-outs, bounces, do-not-contact rows, and
 * TOL-3553 July 2026 bulk recipients (mark DNC, source `tol-3553`) are imported
 * from a JSON file that stays outside this repo.
 *
 * Default is dry-run. `--apply` writes an undo file outside the repo, then
 * updates matching people and creates a suppressed person for every address
 * that is not already in Twenty.
 *
 * Input JSON:
 *   { "records": [ { "email": "a@b.com", "mark": "OPTED_OUT"|"BOUNCED"|"DNC", "source": "mailgun"|"ghost"|"tol-3553"|"manual" } ] }
 *
 *   node scripts/konative-twenty-suppression-sync.mjs --input suppressions.json
 *   node scripts/konative-twenty-suppression-sync.mjs --input suppressions.json --apply --output-dir ~/konative-private/suppression-sync
 *   node scripts/konative-twenty-suppression-sync.mjs --undo ~/konative-private/suppression-sync/undo-....json --apply
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const TOOL_VERSION = 'konative-twenty-suppression-sync-v0.2.0';
export const ALLOWED_MARKS = Object.freeze(['DNC', 'OPTED_OUT', 'BOUNCED']);
export const MAX_PAGES = 200;

const normEmail = (v) => String(v ?? '').trim().toLowerCase();

export function validateInput(doc) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.records)) {
    throw new Error('Input must be { "records": [ { "email", "mark", "source" } ] }');
  }
  if (doc.records.length === 0) throw new Error('Input records array is empty');
  const out = [];
  for (const row of doc.records) {
    const email = normEmail(row?.email);
    const mark = String(row?.mark ?? '').trim().toUpperCase();
    const source = String(row?.source ?? 'manual').trim();
    if (!email || !email.includes('@')) throw new Error(`Invalid email in record: ${JSON.stringify(row)}`);
    if (!ALLOWED_MARKS.includes(mark)) throw new Error(`Invalid mark "${row?.mark}" for ${email}`);
    if (!source) throw new Error(`Missing source for ${email}`);
    out.push({ email, mark, source });
  }
  return out;
}

export function planUpdates(records, peopleByEmail) {
  const byKey = new Map();
  for (const rec of records) {
    const person = peopleByEmail.get(rec.email);
    const key = person ? `id:${person.id}` : `new:${rec.email}`;
    const existing = byKey.get(key);
    if (existing) {
      if (existing.mark !== rec.mark) {
        throw new Error(`Conflicting marks for ${rec.email}: ${existing.mark} vs ${rec.mark}`);
      }
      if (!existing.sources.includes(rec.source)) existing.sources.push(rec.source);
      continue;
    }
    if (person) {
      const prior = {
        doNotContact: person.doNotContact === true,
        outreachStatus: person.outreachStatus ?? null,
      };
      const already = prior.doNotContact === true && String(prior.outreachStatus ?? '').toUpperCase() === rec.mark;
      byKey.set(key, {
        op: already ? 'skip' : 'update',
        id: person.id,
        email: rec.email,
        mark: rec.mark,
        sources: [rec.source],
        prior,
        next: { doNotContact: true, outreachStatus: rec.mark },
      });
    } else {
      byKey.set(key, {
        op: 'create',
        email: rec.email,
        mark: rec.mark,
        sources: [rec.source],
        next: {
          doNotContact: true,
          outreachStatus: rec.mark,
          emails: { primaryEmail: rec.email },
          name: { firstName: 'Suppressed', lastName: 'Contact' },
        },
      });
    }
  }
  const actions = [...byKey.values()];
  return {
    planned: actions.filter((action) => action.op !== 'skip'),
    skipped: actions.filter((action) => action.op === 'skip'),
  };
}

function unwrapTypeName(type) {
  let current = type;
  while (current?.ofType) current = current.ofType;
  return current?.name || '';
}

export function validateSuppressionSchema(data) {
  const updateFields = data?.update?.inputFields ?? [];
  const createNames = new Set((data?.create?.inputFields ?? []).map((field) => field.name));
  const updateNames = new Set(updateFields.map((field) => field.name));
  const mutations = new Set((data?.mutation?.fields ?? []).map((field) => field.name));
  for (const field of ['doNotContact', 'outreachStatus']) {
    if (!updateNames.has(field) || !createNames.has(field)) {
      throw new Error(`Twenty person input is missing ${field}`);
    }
  }
  for (const field of ['emails', 'name']) {
    if (!createNames.has(field)) throw new Error(`Twenty PersonCreateInput is missing ${field}`);
  }
  for (const mutation of ['createPerson', 'updatePerson', 'deletePerson']) {
    if (!mutations.has(mutation)) throw new Error(`Twenty mutation is missing ${mutation}`);
  }
  const statusField = updateFields.find((field) => field.name === 'outreachStatus');
  return { outreachStatusTypeName: unwrapTypeName(statusField?.type) };
}

export function assertStatusEnumAllowsMarks(enumType) {
  if (!enumType || enumType.kind !== 'ENUM') return;
  const values = new Set((enumType.enumValues ?? []).map((value) => value.name));
  for (const mark of ALLOWED_MARKS) {
    if (!values.has(mark)) {
      throw new Error(`Twenty outreachStatus enum ${enumType.name || ''} does not allow ${mark}`);
    }
  }
}

export async function fetchGraphql(baseUrl, token, query, variables = {}, fetchImpl = fetch) {
  const res = await fetchImpl(`${String(baseUrl).replace(/\/+$/, '')}/graphql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ query, variables }),
  });
  let body;
  try {
    body = await res.json();
  } catch {
    throw new Error('suppression-source-invalid-json');
  }
  if (!body || typeof body !== 'object' || !res.ok || body.errors?.length || body.data === undefined) {
    const msg = body?.errors?.map((error) => error.message).join('; ') || `HTTP ${res.status}`;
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
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data = await gql(PEOPLE_PAGE, { after });
    const people = data?.people;
    if (!people) throw new Error('suppression-source-error');
    for (const edge of people.edges ?? []) {
      const node = edge?.node;
      if (!node?.id) continue;
      const addrs = [node.emails?.primaryEmail, ...(node.emails?.additionalEmails ?? [])];
      for (const addr of addrs) {
        const email = normEmail(addr);
        if (email && !byEmail.has(email)) byEmail.set(email, node);
      }
    }
    if (!people.pageInfo?.hasNextPage) return byEmail;
    after = people.pageInfo.endCursor;
    if (!after) throw new Error('suppression-source-error');
  }
  throw new Error('suppression-source-too-large');
}

const UPDATE_PERSON = `
  mutation SuppressionSyncUpdate($id: ID!, $data: PersonUpdateInput!) {
    updatePerson(id: $id, data: $data) { id }
  }`;

const CREATE_PERSON = `
  mutation SuppressionSyncCreate($data: PersonCreateInput!) {
    createPerson(data: $data) { id }
  }`;

const DELETE_PERSON = `
  mutation SuppressionSyncDelete($id: ID!) {
    deletePerson(id: $id) { id }
  }`;

export async function applyPlan(env, planned, fetchImpl = fetch) {
  const token = (env.TWENTY_API_TOKEN || env.TWENTY_API_KEY || '').trim();
  const base = (env.TWENTY_API_URL || '').trim();
  if (!token || !base) throw new Error('TWENTY_API_URL and TWENTY_API_TOKEN are required');
  const gql = (query, variables) => fetchGraphql(base, token, query, variables, fetchImpl);
  const applied = [];
  for (const item of planned) {
    if (item.op === 'update') {
      await gql(UPDATE_PERSON, { id: item.id, data: item.next });
      applied.push({ op: 'update', id: item.id, email: item.email, prior: item.prior });
    } else if (item.op === 'create') {
      const data = await gql(CREATE_PERSON, { data: item.next });
      const id = data?.createPerson?.id;
      if (!id) throw new Error(`createPerson returned no id for ${item.email}`);
      applied.push({ op: 'create', id, email: item.email });
    } else {
      throw new Error(`Refusing unknown plan op ${item.op}`);
    }
  }
  return applied;
}

export async function restoreUndo(env, undo, fetchImpl = fetch) {
  const token = (env.TWENTY_API_TOKEN || env.TWENTY_API_KEY || '').trim();
  const base = (env.TWENTY_API_URL || '').trim();
  if (!token || !base) throw new Error('TWENTY_API_URL and TWENTY_API_TOKEN are required');
  if (!undo || !Array.isArray(undo.actions)) throw new Error('Undo file must contain an actions array');
  const gql = (query, variables) => fetchGraphql(base, token, query, variables, fetchImpl);
  const restored = [];
  for (const action of undo.actions) {
    if (action.op === 'update') {
      await gql(UPDATE_PERSON, { id: action.id, data: action.prior });
      restored.push(action);
    } else if (action.op === 'create') {
      await gql(DELETE_PERSON, { id: action.id });
      restored.push(action);
    } else {
      throw new Error(`Refusing unknown undo op ${action.op}`);
    }
  }
  return restored;
}

export function assertOutputOutsideRepo(outputDir, repoRoot) {
  const rel = relative(resolve(repoRoot), resolve(outputDir));
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error(`Refusing to write undo receipts inside Git repository: ${resolve(outputDir)}`);
  }
  return resolve(outputDir);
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

function twentyEnv(env) {
  const token = (env.TWENTY_API_TOKEN || env.TWENTY_API_KEY || '').trim();
  const base = (env.TWENTY_API_URL || '').trim();
  if (!token || !base) throw new Error('TWENTY_API_URL and TWENTY_API_TOKEN are required');
  return { token, base };
}

const SCHEMA_QUERY = `{
  update: __type(name: "PersonUpdateInput") { inputFields { name type { kind name ofType { kind name ofType { kind name } } } } }
  create: __type(name: "PersonCreateInput") { inputFields { name } }
  mutation: __type(name: "Mutation") { fields { name } }
}`;

async function assertLiveSchema(env, fetchImpl) {
  const { token, base } = twentyEnv(env);
  const data = await fetchGraphql(base, token, SCHEMA_QUERY, {}, fetchImpl);
  const parsed = validateSuppressionSchema(data);
  if (!parsed.outreachStatusTypeName) return;
  const enumData = await fetchGraphql(
    base,
    token,
    `query { __type(name: ${JSON.stringify(parsed.outreachStatusTypeName)}) { kind name enumValues { name } } }`,
    {},
    fetchImpl,
  );
  assertStatusEnumAllowsMarks(enumData?.__type);
}

function writePrivate(path, content) {
  writeFileSync(path, content, { encoding: 'utf8', mode: 0o600 });
  chmodSync(path, 0o600);
}

function argValue(args, flag) {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}`);
  return value;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const undoPath = argValue(args, '--undo');
  if (undoPath) {
    const undo = JSON.parse(readFileSync(resolve(undoPath), 'utf8'));
    const count = Array.isArray(undo.actions) ? undo.actions.length : 0;
    process.stdout.write(`${JSON.stringify({ tool: TOOL_VERSION, undo: true, dryRun: !apply, actions: count })}\n`);
    if (!apply) return;
    const restored = await restoreUndo(process.env, undo);
    process.stdout.write(`${JSON.stringify({ restored: restored.length })}\n`);
    return;
  }

  const inputPath = argValue(args, '--input');
  if (!inputPath) {
    throw new Error('Usage: node scripts/konative-twenty-suppression-sync.mjs --input suppressions.json [--apply --output-dir DIR] | --undo file.json [--apply]');
  }
  const records = validateInput(JSON.parse(readFileSync(resolve(inputPath), 'utf8')));
  const peopleByEmail = await loadAllPeople(process.env);
  const { planned, skipped } = planUpdates(records, peopleByEmail);
  const creates = planned.filter((item) => item.op === 'create').length;
  const updates = planned.filter((item) => item.op === 'update').length;
  process.stdout.write(`${JSON.stringify({ tool: TOOL_VERSION, dryRun: !apply, updates, creates, skipped: skipped.length })}\n`);
  for (const item of planned) {
    process.stdout.write(`  ${item.op} ${item.email} → ${item.mark} (${item.sources.join(',')})\n`);
  }
  if (!apply) return;

  const outputArg = argValue(args, '--output-dir');
  if (!outputArg) throw new Error('--apply requires --output-dir outside the repo');
  const repoRoot = findRepoRoot(dirname(fileURLToPath(import.meta.url))) ?? process.cwd();
  const outputDir = assertOutputOutsideRepo(outputArg, repoRoot);
  await assertLiveSchema(process.env, fetch);
  mkdirSync(outputDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const receiptPath = resolve(outputDir, `undo-${stamp}.json`);
  const applied = [];
  try {
    for (const item of planned) {
      const [one] = await applyPlan(process.env, [item]);
      applied.push(one);
    }
  } finally {
    writePrivate(receiptPath, `${JSON.stringify({ tool: TOOL_VERSION, actions: applied }, null, 2)}\n`);
  }
  process.stdout.write(`${JSON.stringify({ applied: applied.length, undo: receiptPath })}\n`);
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  main().catch((error) => {
    process.stderr.write(`${error.message || error}\n`);
    process.exitCode = 1;
  });
}
