#!/usr/bin/env node

/**
 * Write Konative suppression rows into the one Twenty source (K-09 / KON-47).
 *
 * The shared send check in web/src/lib/outreach/suppression.ts reads:
 * - do-not-contact: doNotContact = true
 * - opt-outs: outreachStatus = OPTED_OUT
 * - bounces: mailable = false
 * - July 2026 bulk recipients (TOL-3553): a note titled
 *   konative-suppression:july-2026-bulk targeted at the person
 *
 * Person.outreachStatus has no DNC or BOUNCED value. This tool refuses to
 * write those retired statuses. Default is dry-run. --apply writes an undo
 * file outside the repo, then updates people and creates the July note.
 * It does not send mail and does not turn send flags on.
 *
 * Input JSON stays outside the repo:
 *   { "records": [ { "email", "kind": "opt-out"|"bounce"|"do-not-contact"|"july-2026-bulk", "source" } ] }
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const TOOL_VERSION = 'konative-twenty-suppression-sync-v1';
export const JULY_2026_BULK_NOTE_TITLE = 'konative-suppression:july-2026-bulk';
export const KINDS = Object.freeze(['opt-out', 'bounce', 'do-not-contact', 'july-2026-bulk']);
export const RETIRED_OUTREACH_STATUSES = Object.freeze(['DNC', 'BOUNCED']);
export const MAX_PAGES = 100;

const PEOPLE_BY_EMAIL = `
  query SuppressionSyncByEmail($filter: PersonFilterInput!) {
    people(first: 50, filter: $filter) {
      pageInfo { hasNextPage }
      edges { node { id doNotContact outreachStatus mailable emails { primaryEmail additionalEmails } } }
    }
  }`;

const JULY_NOTES_PAGE = `
  query SuppressionSyncJulyNotes($after: String, $title: String!) {
    notes(first: 50, after: $after, filter: { title: { eq: $title } }) {
      pageInfo { hasNextPage endCursor }
      edges { node { id noteTargets(first: 50) {
        pageInfo { hasNextPage }
        edges { node { targetPerson { id emails { primaryEmail additionalEmails } } } }
      } } }
    }
  }`;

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

const CREATE_NOTE = `
  mutation SuppressionSyncNote($data: NoteCreateInput!) {
    createNote(data: $data) { id }
  }`;

const CREATE_NOTE_TARGET = `
  mutation SuppressionSyncNoteTarget($data: NoteTargetCreateInput!) {
    createNoteTarget(data: $data) { id }
  }`;

const DELETE_NOTE = `
  mutation SuppressionSyncDeleteNote($id: ID!) {
    deleteNote(id: $id) { id }
  }`;

const SCHEMA_QUERY = `{
  update: __type(name: "PersonUpdateInput") { inputFields { name type { kind name ofType { kind name ofType { kind name } } } } }
  create: __type(name: "PersonCreateInput") { inputFields { name } }
  noteCreate: __type(name: "NoteCreateInput") { inputFields { name } }
  noteTargetCreate: __type(name: "NoteTargetCreateInput") { inputFields { name } }
}`;

export function normalizeEmail(value) {
  const raw = String(value ?? '').trim();
  const match = raw.match(/<([^>]+)>/);
  return (match ? match[1] : raw).trim().toLowerCase();
}

function statusValue(value) {
  if (value && typeof value === 'object') return statusValue(value.value ?? value.name ?? '');
  return String(value ?? '').trim().toUpperCase();
}

export function validateRecords(doc) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.records)) {
    throw new Error('Input must be { "records": [ { "email", "kind", "source" } ] }');
  }
  if (doc.records.length === 0) throw new Error('Input records array is empty');
  return doc.records.map((row, index) => {
    const email = normalizeEmail(row?.email);
    const kind = String(row?.kind ?? '').trim();
    const source = String(row?.source ?? '').trim();
    if (!email.includes('@') || email.startsWith('@') || email.endsWith('@')) {
      throw new Error(`Invalid email at records[${index}]`);
    }
    if (!KINDS.includes(kind)) throw new Error(`Invalid kind at records[${index}]`);
    if (RETIRED_OUTREACH_STATUSES.includes(kind)) {
      throw new Error(`Refusing retired status at records[${index}]`);
    }
    if (!source) throw new Error(`Missing source at records[${index}]`);
    return { email, kind, source };
  });
}

function personPatch(kinds) {
  const next = {};
  if (kinds.has('opt-out')) {
    next.doNotContact = true;
    next.outreachStatus = 'OPTED_OUT';
  }
  if (kinds.has('bounce')) next.mailable = false;
  if (kinds.has('do-not-contact')) next.doNotContact = true;
  if (RETIRED_OUTREACH_STATUSES.includes(next.outreachStatus)) {
    throw new Error(`Refusing retired outreachStatus ${next.outreachStatus}`);
  }
  return next;
}

function patchChanges(person, next) {
  return Object.entries(next).some(([key, value]) => {
    if (key === 'outreachStatus') return statusValue(person.outreachStatus) !== value;
    if (key === 'doNotContact') return person.doNotContact !== value;
    if (key === 'mailable') return person.mailable !== value;
    return person[key] !== value;
  });
}

function priorOf(person, next) {
  const prior = {};
  for (const key of Object.keys(next)) {
    if (key === 'outreachStatus') {
      const current = statusValue(person.outreachStatus);
      prior[key] = current || null;
    } else {
      prior[key] = person[key] ?? null;
    }
  }
  return prior;
}

function noteBody(sources) {
  return [
    'TOL-3553 July 2026 bulk recipient. Do not cold re-sequence.',
    `Sources: ${sources.join(', ')}`,
  ].join('\n');
}

/**
 * Plan Twenty writes. July bulk recipients become a note the shared checker
 * already queries. Opt-outs, bounces, and do-not-contact use live person fields.
 */
export function planSuppression(records, peopleByEmail, notedPersonIds) {
  const grouped = new Map();
  for (const rec of records) {
    const current = grouped.get(rec.email) ?? { email: rec.email, kinds: new Set(), sources: [] };
    current.kinds.add(rec.kind);
    if (!current.sources.includes(rec.source)) current.sources.push(rec.source);
    grouped.set(rec.email, current);
  }

  const planned = [];
  const skipped = [];
  for (const group of grouped.values()) {
    const person = peopleByEmail.get(group.email) ?? null;
    const next = personPatch(group.kinds);
    const needsPerson = Object.keys(next).length > 0 || group.kinds.has('july-2026-bulk');
    if (Object.keys(next).length > 0) {
      if (!person) {
        planned.push({
          op: 'create-person',
          email: group.email,
          sources: group.sources,
          next: {
            ...next,
            emails: { primaryEmail: group.email },
            name: { firstName: 'Suppressed', lastName: 'Contact' },
          },
        });
      } else if (patchChanges(person, next)) {
        planned.push({
          op: 'update-person',
          id: person.id,
          email: group.email,
          sources: group.sources,
          prior: priorOf(person, next),
          next,
        });
      } else {
        skipped.push({ op: 'update-person', email: group.email, reason: 'already-set' });
      }
    } else if (!person && needsPerson) {
      planned.push({
        op: 'create-person',
        email: group.email,
        sources: group.sources,
        next: {
          emails: { primaryEmail: group.email },
          name: { firstName: 'Suppressed', lastName: 'Contact' },
        },
      });
    }

    if (group.kinds.has('july-2026-bulk')) {
      const personId = person?.id ?? null;
      if (personId && notedPersonIds.has(personId)) {
        skipped.push({ op: 'create-note', email: group.email, reason: 'note-exists' });
      } else {
        planned.push({
          op: 'create-note',
          email: group.email,
          personId,
          title: JULY_2026_BULK_NOTE_TITLE,
          body: noteBody(group.sources),
          sources: group.sources,
        });
      }
    }
  }
  return { planned, skipped };
}

export function summarizePlan(planned, skipped) {
  const count = (op) => planned.filter((item) => item.op === op).length;
  return {
    creates: count('create-person'),
    updates: count('update-person'),
    notes: count('create-note'),
    skipped: skipped.length,
  };
}

function unwrapTypeName(type) {
  let current = type;
  while (current?.ofType) current = current.ofType;
  return current?.name || '';
}

export function assertSuppressionSchema(schema) {
  const updateNames = new Set((schema?.update?.inputFields ?? []).map((field) => field.name));
  const createNames = new Set((schema?.create?.inputFields ?? []).map((field) => field.name));
  const mutations = new Set((schema?.mutation?.fields ?? []).map((field) => field.name));
  const noteNames = new Set((schema?.noteCreate?.inputFields ?? []).map((field) => field.name));
  const targetNames = new Set((schema?.noteTargetCreate?.inputFields ?? []).map((field) => field.name));
  for (const field of ['doNotContact', 'mailable', 'outreachStatus']) {
    if (!updateNames.has(field) || !createNames.has(field)) {
      throw new Error(`Twenty person input is missing ${field}`);
    }
  }
  for (const field of ['emails', 'name']) {
    if (!createNames.has(field)) throw new Error(`Twenty PersonCreateInput is missing ${field}`);
  }
  if (schema?.mutation) {
    for (const name of ['createPerson', 'updatePerson', 'deletePerson', 'createNote', 'deleteNote', 'createNoteTarget']) {
      if (!mutations.has(name)) throw new Error(`Twenty mutation is missing ${name}`);
    }
  }
  if (!noteNames.has('title') || !noteNames.has('bodyV2')) {
    throw new Error('NoteCreateInput cannot store the July bulk note');
  }
  if (!targetNames.has('noteId') || !targetNames.has('targetPersonId')) {
    throw new Error('NoteTargetCreateInput cannot target a person');
  }
  const statusField = (schema?.update?.inputFields ?? []).find((field) => field.name === 'outreachStatus');
  return { outreachStatusTypeName: unwrapTypeName(statusField?.type) };
}

export function assertStatusEnum(enumType) {
  if (!enumType || enumType.kind !== 'ENUM') {
    throw new Error('Twenty outreachStatus type is not an enum');
  }
  const values = new Set((enumType.enumValues ?? []).map((value) => value.name));
  if (!values.has('OPTED_OUT')) throw new Error(`Twenty outreachStatus enum ${enumType.name || ''} does not allow OPTED_OUT`);
  return values;
}

export function assertOutputOutsideRepo(outputDir, repoRoot) {
  const output = resolve(outputDir);
  const repo = resolve(repoRoot);
  const rel = relative(repo, output);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error(`Refusing to write undo receipts inside the Git repository: ${output}`);
  }
  return output;
}

export function assertInputOutsideRepo(inputPath, repoRoot) {
  const input = resolve(inputPath);
  const repo = resolve(repoRoot);
  const rel = relative(repo, input);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error(`Refusing to read a suppression export from inside the Git repository: ${input}`);
  }
  return input;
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

function writePrivate(path, content) {
  writeFileSync(path, content, { encoding: 'utf8', mode: 0o600 });
  chmodSync(path, 0o600);
}

async function fetchGraphqlOnce(baseUrl, token, query, variables, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(`${String(baseUrl).replace(/\/+$/, '')}/graphql`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
  } catch {
    throw new Error('suppression-source-unreachable');
  }
  if (response.status === 429 || response.status === 502 || response.status === 503) {
    throw new Error(`suppression-source-http-${response.status}`);
  }
  let body;
  try {
    body = await response.json();
  } catch {
    if (!response.ok) throw new Error(`suppression-source-http-${response.status}`);
    throw new Error('suppression-source-invalid-json');
  }
  if (!response.ok || body?.errors?.length || body?.data === undefined) {
    const message = body?.errors?.map((error) => error.message).join('; ') || `HTTP ${response.status}`;
    throw new Error(`Twenty GraphQL error: ${message}`);
  }
  return body.data;
}

export async function fetchGraphql(baseUrl, token, query, variables = {}, fetchImpl = fetch) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await fetchGraphqlOnce(baseUrl, token, query, variables, fetchImpl);
    } catch (error) {
      lastError = error;
      const message = String(error?.message || error);
      const retry = /suppression-source-http-429|suppression-source-http-502|suppression-source-http-503|suppression-source-unreachable/.test(message);
      if (!retry || attempt === 2) throw error;
      await delay(400 * (attempt + 1));
    }
  }
  throw lastError;
}

function twentyEnv(env) {
  const token = (env.TWENTY_API_TOKEN || env.TWENTY_API_KEY || '').trim();
  const base = (env.TWENTY_API_URL || '').trim();
  if (!token || !base) throw new Error('TWENTY_API_URL and TWENTY_API_TOKEN are required');
  return { token, base };
}

function addressesOf(emails) {
  return [emails?.primaryEmail, ...(emails?.additionalEmails ?? [])]
    .map((value) => normalizeEmail(value))
    .filter(Boolean);
}

const PAGE_PAUSE_MS = 250;

function delay(ms) {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

async function eachPage(gql, query, variablesFor, read, pauseMs = 0) {
  let after = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data = await gql(query, variablesFor(after));
    const parsed = read(data);
    if (!parsed.pageInfo?.hasNextPage) return parsed.done;
    after = parsed.pageInfo.endCursor;
    if (!after) throw new Error('suppression-source-error');
    if (pauseMs > 0) await delay(pauseMs);
  }
  throw new Error('suppression-source-too-large');
}

export function peopleFilterForEmails(emails) {
  const unique = [...new Set(emails.map((email) => normalizeEmail(email)).filter(Boolean))];
  if (unique.length === 0) throw new Error('no emails');
  return { or: unique.map((email) => ({ emails: { primaryEmail: { eq: email } } })) };
}

export async function loadSuppressionIndex(env, emails, fetchImpl = fetch, pauseMs = PAGE_PAUSE_MS) {
  const { token, base } = twentyEnv(env);
  const gql = (query, variables) => fetchGraphql(base, token, query, variables, fetchImpl);
  const byEmail = new Map();
  const unique = [...new Set(emails.map((email) => normalizeEmail(email)).filter(Boolean))];
  for (let index = 0; index < unique.length; index += 20) {
    const filter = peopleFilterForEmails(unique.slice(index, index + 20));
    const data = await gql(PEOPLE_BY_EMAIL, { filter });
    const people = data?.people;
    if (!people) throw new Error('suppression-source-error');
    if (people.pageInfo?.hasNextPage) throw new Error('suppression-source-error');
    for (const edge of people.edges ?? []) {
      const node = edge?.node;
      if (!node?.id) continue;
      for (const email of addressesOf(node.emails)) {
        if (!byEmail.has(email)) byEmail.set(email, node);
      }
    }
    if (pauseMs > 0 && index + 20 < unique.length) await delay(pauseMs);
  }
  const notedPersonIds = new Set();
  await eachPage(
    gql,
    JULY_NOTES_PAGE,
    (after) => ({ after, title: JULY_2026_BULK_NOTE_TITLE }),
    (data) => {
      const notes = data?.notes;
      if (!notes) throw new Error('suppression-source-error');
      for (const edge of notes.edges ?? []) {
        const targets = edge?.node?.noteTargets;
        if (targets?.pageInfo?.hasNextPage) throw new Error('suppression-source-error');
        const targetEdges = targets?.edges ?? [];
        if (targetEdges.length === 0) throw new Error('suppression-source-error');
        for (const target of targetEdges) {
          const person = target?.node?.targetPerson;
          if (!person?.id || addressesOf(person.emails).length === 0) {
            throw new Error('suppression-source-error');
          }
          notedPersonIds.add(person.id);
        }
      }
      return { pageInfo: notes.pageInfo, done: notedPersonIds };
    },
    pauseMs,
  );
  return { byEmail, notedPersonIds };
}

export async function applyPlan(env, planned, fetchImpl = fetch, state = {}) {
  const { token, base } = twentyEnv(env);
  const gql = (query, variables) => fetchGraphql(base, token, query, variables, fetchImpl);
  const createdIds = state.createdIds ?? new Map();
  const applied = state.applied ?? [];
  state.createdIds = createdIds;
  state.applied = applied;
  for (const item of planned) {
    if (item.op === 'create-person') {
      assertNoRetiredWrite(item.next);
      const data = await gql(CREATE_PERSON, { data: item.next });
      const id = data?.createPerson?.id;
      if (!id) throw new Error('createPerson returned no id');
      createdIds.set(item.email, id);
      applied.push({ op: 'create-person', id, email: item.email });
    } else if (item.op === 'update-person') {
      assertNoRetiredWrite(item.next);
      await gql(UPDATE_PERSON, { id: item.id, data: item.next });
      applied.push({ op: 'update-person', id: item.id, email: item.email, prior: item.prior });
    } else if (item.op === 'create-note') {
      const personId = item.personId || createdIds.get(item.email);
      if (!personId) throw new Error('july-2026-bulk note has no person');
      if (item.title !== JULY_2026_BULK_NOTE_TITLE) throw new Error('Refusing unexpected note title');
      const note = await gql(CREATE_NOTE, {
        data: { title: item.title, bodyV2: { markdown: item.body } },
      });
      const noteId = note?.createNote?.id;
      if (!noteId) throw new Error('createNote returned no id');
      applied.push({ op: 'create-note', id: noteId, personId, email: item.email });
      const target = await gql(CREATE_NOTE_TARGET, { data: { noteId, targetPersonId: personId } });
      const targetId = target?.createNoteTarget?.id;
      if (!targetId) throw new Error('createNoteTarget returned no id');
      applied[applied.length - 1].targetId = targetId;
    } else {
      throw new Error(`Refusing unknown plan op ${item.op}`);
    }
  }
  return applied;
}

function assertNoRetiredWrite(data) {
  if (RETIRED_OUTREACH_STATUSES.includes(data?.outreachStatus)) {
    throw new Error(`Refusing retired outreachStatus ${data.outreachStatus}`);
  }
}

export async function restoreUndo(env, undo, fetchImpl = fetch) {
  const { token, base } = twentyEnv(env);
  if (!undo || !Array.isArray(undo.actions)) throw new Error('Undo file must contain an actions array');
  const gql = (query, variables) => fetchGraphql(base, token, query, variables, fetchImpl);
  const restored = [];
  for (const action of [...undo.actions].reverse()) {
    if (action.op === 'create-note') {
      await gql(DELETE_NOTE, { id: action.id });
    } else if (action.op === 'update-person') {
      await gql(UPDATE_PERSON, { id: action.id, data: action.prior });
    } else if (action.op === 'create-person') {
      await gql(DELETE_PERSON, { id: action.id });
    } else {
      throw new Error(`Refusing unknown undo op ${action.op}`);
    }
    restored.push(action.op);
  }
  return restored;
}

async function assertLiveSchema(env, fetchImpl) {
  const { token, base } = twentyEnv(env);
  const schema = await fetchGraphql(base, token, SCHEMA_QUERY, {}, fetchImpl);
  const parsed = assertSuppressionSchema(schema);
  if (!parsed.outreachStatusTypeName) throw new Error('Twenty outreachStatus type is missing');
  const enumData = await fetchGraphql(
    base,
    token,
    'query SuppressionSyncEnum($name: String!) { __type(name: $name) { kind name enumValues { name } } }',
    { name: parsed.outreachStatusTypeName },
    fetchImpl,
  );
  assertStatusEnum(enumData?.__type);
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
  const repoRoot = findRepoRoot(dirname(fileURLToPath(import.meta.url))) ?? process.cwd();
  const undoPath = argValue(args, '--undo');
  if (undoPath) {
    const undo = JSON.parse(readFileSync(assertInputOutsideRepo(undoPath, repoRoot), 'utf8'));
    const count = Array.isArray(undo.actions) ? undo.actions.length : 0;
    process.stdout.write(`${JSON.stringify({ tool: TOOL_VERSION, undo: true, dryRun: !apply, actions: count })}\n`);
    if (!apply) return;
    const restored = await restoreUndo(process.env, undo);
    process.stdout.write(`${JSON.stringify({ restored: restored.length })}\n`);
    return;
  }

  const inputPath = argValue(args, '--input');
  if (!inputPath) {
    throw new Error('Usage: node scripts/konative-twenty-suppression-sync.mjs --input file.json [--apply --output-dir DIR] | --undo file.json [--apply]');
  }
  const records = validateRecords(JSON.parse(readFileSync(assertInputOutsideRepo(inputPath, repoRoot), 'utf8')));
  const { byEmail, notedPersonIds } = await loadSuppressionIndex(process.env, records.map((record) => record.email));
  const { planned, skipped } = planSuppression(records, byEmail, notedPersonIds);
  process.stdout.write(`${JSON.stringify({ tool: TOOL_VERSION, dryRun: !apply, ...summarizePlan(planned, skipped) })}\n`);
  if (!apply) return;

  const outputArg = argValue(args, '--output-dir');
  if (!outputArg) throw new Error('--apply requires --output-dir outside the repo');
  const outputDir = assertOutputOutsideRepo(outputArg, repoRoot);
  await assertLiveSchema(process.env, fetch);
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  chmodSync(outputDir, 0o700);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const receiptPath = resolve(outputDir, `undo-${stamp}.json`);
  const state = { createdIds: new Map(), applied: [] };
  try {
    for (const item of planned) {
      await applyPlan(process.env, [item], fetch, state);
    }
  } finally {
    writePrivate(receiptPath, `${JSON.stringify({ tool: TOOL_VERSION, actions: state.applied }, null, 2)}\n`);
  }
  process.stdout.write(`${JSON.stringify({ applied: state.applied.length, undo: receiptPath })}\n`);
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  main().catch((error) => {
    process.stderr.write(`${error.message || error}\n`);
    process.exitCode = 1;
  });
}
