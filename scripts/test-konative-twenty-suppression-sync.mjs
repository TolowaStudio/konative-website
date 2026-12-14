import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  applyPlan,
  assertOutputOutsideRepo,
  assertStatusEnumAllowsMarks,
  fetchGraphql,
  loadAllPeople,
  MAX_PAGES,
  planUpdates,
  restoreUndo,
  validateInput,
  validateSuppressionSchema,
} from './konative-twenty-suppression-sync.mjs';

const scriptPath = resolve(dirname(fileURLToPath(import.meta.url)), 'konative-twenty-suppression-sync.mjs');
const env = { TWENTY_API_TOKEN: 't', TWENTY_API_URL: 'https://twenty.test' };

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

test('validateInput accepts the four suppression categories', () => {
  const records = validateInput({
    records: [
      { email: ' Opt@Example.com ', mark: 'opted_out', source: 'mailgun' },
      { email: 'bounce@example.com', mark: 'BOUNCED', source: 'mailgun' },
      { email: 'dnc@example.com', mark: 'DNC', source: 'manual' },
      { email: 'bulk@example.com', mark: 'DNC', source: 'tol-3553' },
    ],
  });
  assert.equal(records[0].email, 'opt@example.com');
  assert.equal(records[0].mark, 'OPTED_OUT');
  assert.equal(records[3].source, 'tol-3553');
});

test('planUpdates creates a suppressed person when the address is not in Twenty', () => {
  const people = new Map([
    ['known@example.com', { id: 'p1', doNotContact: false, outreachStatus: null }],
  ]);
  const { planned, skipped } = planUpdates([
    { email: 'known@example.com', mark: 'DNC', source: 'manual' },
    { email: 'bulk@example.com', mark: 'DNC', source: 'tol-3553' },
  ], people);
  assert.equal(skipped.length, 0);
  assert.equal(planned.find((item) => item.email === 'known@example.com').op, 'update');
  const created = planned.find((item) => item.email === 'bulk@example.com');
  assert.equal(created.op, 'create');
  assert.equal(created.next.doNotContact, true);
  assert.equal(created.next.outreachStatus, 'DNC');
  assert.equal(created.next.emails.primaryEmail, 'bulk@example.com');
});

test('planUpdates rejects conflicting marks for one person', () => {
  const people = new Map([
    ['a@example.com', { id: 'p1', doNotContact: false, outreachStatus: null, emails: { additionalEmails: [] } }],
  ]);
  assert.throws(
    () => planUpdates([
      { email: 'a@example.com', mark: 'DNC', source: 'manual' },
      { email: 'a@example.com', mark: 'BOUNCED', source: 'mailgun' },
    ], people),
    /Conflicting marks/,
  );
});

test('fetchGraphql fails closed on a body that will not parse', async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    json: async () => { throw new Error('bad'); },
  });
  await assert.rejects(
    () => fetchGraphql('https://twenty.test', 't', '{ people { id } }', {}, fetchImpl),
    /suppression-source-invalid-json/,
  );
});

test('loadAllPeople throws when Twenty is larger than the page cap', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return jsonResponse({
      data: {
        people: {
          edges: [{ node: { id: `p${calls}`, emails: { primaryEmail: `p${calls}@example.com` }, doNotContact: true } }],
          pageInfo: { hasNextPage: true, endCursor: `c${calls}` },
        },
      },
    });
  };
  await assert.rejects(() => loadAllPeople(env, fetchImpl), /suppression-source-too-large/);
  assert.equal(calls, MAX_PAGES);
});

test('applyPlan updates an existing person and creates a missing one', async () => {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.query);
    if (body.query.includes('createPerson')) {
      return jsonResponse({ data: { createPerson: { id: 'new-1' } } });
    }
    return jsonResponse({ data: { updatePerson: { id: body.variables.id } } });
  };
  const applied = await applyPlan(env, [
    {
      op: 'update',
      id: 'p1',
      email: 'known@example.com',
      prior: { doNotContact: false, outreachStatus: null },
      next: { doNotContact: true, outreachStatus: 'OPTED_OUT' },
    },
    {
      op: 'create',
      email: 'bulk@example.com',
      next: {
        doNotContact: true,
        outreachStatus: 'DNC',
        emails: { primaryEmail: 'bulk@example.com' },
        name: { firstName: 'Suppressed', lastName: 'Contact' },
      },
    },
  ], fetchImpl);
  assert.deepEqual(applied.map((item) => item.op), ['update', 'create']);
  assert.equal(applied[1].id, 'new-1');
  assert.equal(calls.length, 2);
});

test('restoreUndo puts prior fields back and deletes created people', async () => {
  const ops = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    ops.push(body.query.includes('deletePerson') ? 'delete' : 'update');
    return jsonResponse({ data: body.query.includes('deletePerson') ? { deletePerson: { id: 'new-1' } } : { updatePerson: { id: 'p1' } } });
  };
  const restored = await restoreUndo(env, {
    actions: [
      { op: 'update', id: 'p1', prior: { doNotContact: false, outreachStatus: null } },
      { op: 'create', id: 'new-1' },
    ],
  }, fetchImpl);
  assert.deepEqual(ops, ['update', 'delete']);
  assert.equal(restored.length, 2);
});

test('schema check refuses a Twenty workspace that cannot store the marks', () => {
  assert.throws(
    () => validateSuppressionSchema({
      update: { inputFields: [{ name: 'doNotContact' }] },
      create: { inputFields: [{ name: 'doNotContact' }] },
      mutation: { fields: [{ name: 'updatePerson' }] },
    }),
    /outreachStatus/,
  );
  assert.throws(
    () => assertStatusEnumAllowsMarks({ kind: 'ENUM', name: 'OutreachStatus', enumValues: [{ name: 'DNC' }] }),
    /does not allow OPTED_OUT/,
  );
});

test('undo receipts cannot be written inside the repo', () => {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  assert.throws(() => assertOutputOutsideRepo(repoRoot, repoRoot), /inside Git repository/);
});

test('the importer runs and fails closed without Twenty config', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'konative-suppression-'));
  const input = resolve(dir, 'in.json');
  writeFileSync(input, JSON.stringify({
    records: [{ email: 'a@example.test', mark: 'DNC', source: 'manual' }],
  }));
  const result = spawnSync(process.execPath, [scriptPath, '--input', input], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stderr}`, /TWENTY_API_URL and TWENTY_API_TOKEN are required/);
});
