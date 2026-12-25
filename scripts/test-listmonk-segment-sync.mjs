import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createFakeListmonk } from './konative-test-fakes.mjs';
import {
  fetchSubscribers,
  groupByList,
  importNewSubscribers,
  isEmailAddress,
  listSlugIndex,
  parseArgs,
  resolveConfiguredList,
  runSync,
  subscribersToImportCsv,
  validateRow,
} from './listmonk-segment-sync.mjs';

test('parseArgs defaults to dry-run', () => {
  assert.deepEqual(parseArgs(['--manifest', '/tmp/x.json']), {
    manifest: '/tmp/x.json',
    apply: false,
    batchSize: 50,
  });
  assert.equal(parseArgs(['--manifest', 'a', '--apply']).apply, true);
});

test('validateRow normalizes email and requires listSlug', () => {
  assert.deepEqual(validateRow({ email: 'A@Example.COM', listSlug: 'konative-warm' }, 0), {
    email: 'a@example.com',
    listSlug: 'konative-warm',
    name: '',
    attribs: {},
  });
  assert.throws(() => validateRow({ email: 'not-an-email', listSlug: 'x' }, 1), /invalid email/);
});

test('groupByList buckets subscribers', () => {
  const rows = [
    validateRow({ email: 'a@ex.test', listSlug: 'seg-a' }, 0),
    validateRow({ email: 'b@ex.test', listSlug: 'seg-b' }, 1),
    validateRow({ email: 'c@ex.test', listSlug: 'seg-a' }, 2),
  ];
  const g = groupByList(rows);
  assert.equal(g.get('seg-a')?.length, 2);
  assert.equal(g.get('seg-b')?.length, 1);
});

test('listSlugIndex maps slug to id', () => {
  const idx = listSlugIndex({ data: { results: [{ id: 3, slug: 'konative-warm' }] } });
  assert.equal(idx.get('konative-warm'), 3);
});

test('subscribersToImportCsv includes header and attribs JSON', () => {
  const csv = subscribersToImportCsv([
    validateRow({ email: 'u@example.test', listSlug: 'seg', name: 'User' }, 0),
  ]);
  assert.match(csv, /^email,name,status,attributes/);
  assert.match(csv, /u@example\.test,User,enabled,\{\}/);
});

test('importNewSubscribers apply posts multipart CSV import params', async () => {
  let sawMultipart = false;
  let paramsJson = null;
  let fileBody = '';
  const res = await importNewSubscribers({
    baseUrl: 'https://listmonk.test',
    authHeader: 'Basic x',
    listId: 12,
    subscribers: [validateRow({ email: 'u@example.test', listSlug: 'seg', name: 'U' }, 0)],
    dryRun: false,
    batchSize: 50,
    fetchImpl: async (_url, init) => {
      if (init.method === 'POST') {
        sawMultipart = init.body instanceof FormData;
        if (init.body instanceof FormData) {
          paramsJson = init.body.get('params');
          const file = init.body.get('file');
          if (file && typeof file === 'object' && 'text' in file) {
            fileBody = await file.text();
          }
        }
      }
      return { status: 200, json: async () => ({ data: { status: 'none' } }) };
    },
  });
  assert.equal(sawMultipart, true);
  assert.deepEqual(JSON.parse(String(paramsJson)), {
    mode: 'subscribe',
    subscription_status: 'confirmed',
    delim: ',',
    lists: [12],
    overwrite: false,
  });
  assert.match(fileBody, /u@example\.test/);
  assert.equal(res.dryRun, false);
  assert.equal(res.batches, 1);
});

test('importNewSubscribers apply splits batches', async () => {
  let posts = 0;
  const subs = Array.from({ length: 3 }, (_, i) =>
    validateRow({ email: `u${i}@example.test`, listSlug: 'seg' }, i),
  );
  await importNewSubscribers({
    baseUrl: 'https://listmonk.test',
    authHeader: 'Basic x',
    listId: 1,
    subscribers: subs,
    dryRun: false,
    batchSize: 2,
    fetchImpl: async (_url, init) => {
      if (init.method === 'POST') posts++;
      return { status: 200, json: async () => ({ data: { status: 'finished' } }) };
    },
  });
  assert.equal(posts, 2);
});

test('importNewSubscribers dry-run does not call fetch', async () => {
  let called = 0;
  const res = await importNewSubscribers({
    baseUrl: 'https://listmonk.test',
    authHeader: 'Basic x',
    listId: 9,
    subscribers: [validateRow({ email: 'u@example.test', listSlug: 'seg', name: 'U' }, 0)],
    dryRun: true,
    fetchImpl: async () => {
      called++;
      return { status: 500, json: async () => ({}) };
    },
  });
  assert.equal(res.dryRun, true);
  assert.equal(called, 0);
});

const withTempManifest = (rows, fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'listmonk-sync-test-'));
  const manifestPath = join(dir, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify(rows));
  return Promise.resolve()
    .then(() => fn(manifestPath))
    .finally(() => rmSync(dir, { recursive: true, force: true }));
};

test('runSync throws when LISTMONK env vars are missing', async () => {
  await assert.rejects(
    () => runSync({ manifestPath: '/nonexistent.json', apply: false, env: {} }),
    /LISTMONK_URL, LISTMONK_USER, and LISTMONK_PASSWORD must be set/,
  );
});

const ENV = { LISTMONK_URL: 'https://listmonk.test', LISTMONK_USER: 'u', LISTMONK_PASSWORD: 'p' };
const LISTS = [{ id: 10, slug: 'seg-a' }, { id: 20, slug: 'seg-b' }];

test('runSync dry-run reads Listmonk but does not import', async () => {
  const listmonk = createFakeListmonk({ lists: LISTS });
  await withTempManifest([{ email: 'a@example.test', listSlug: 'seg-a' }], async (manifestPath) => {
    const res = await runSync({ manifestPath, apply: false, env: ENV, fetchImpl: listmonk.fetchImpl });
    assert.equal(res.dryRun, true);
    assert.equal(res.totalRows, 1);
    assert.deepEqual(res.lists, ['seg-a']);
    assert.equal(listmonk.imports.length, 0);
  });
});

test('runSync --apply resolves all slugs and imports', async () => {
  const listmonk = createFakeListmonk({ lists: LISTS });
  await withTempManifest(
    [
      { email: 'a@example.test', listSlug: 'seg-a' },
      { email: 'b@example.test', listSlug: 'seg-b' },
    ],
    async (manifestPath) => {
      const res = await runSync({ manifestPath, apply: true, env: ENV, fetchImpl: listmonk.fetchImpl });
      assert.equal(res.dryRun, false);
      assert.equal(res.receipts.length, 2);
      assert.deepEqual(listmonk.imports.map((i) => [i.params.lists, i.emails]), [
        [[10], ['a@example.test']],
        [[20], ['b@example.test']],
      ]);
    },
  );
});

test('runSync --apply: leaving any Konative list keeps a person off every list', async () => {
  const listmonk = createFakeListmonk({ lists: LISTS });
  listmonk.seed('a@example.test', { on: { 10: 'unsubscribed', 20: 'confirmed' } });
  await withTempManifest(
    [
      { email: 'a@example.test', listSlug: 'seg-a' },
      { email: 'a@example.test', listSlug: 'seg-b' },
    ],
    async (manifestPath) => {
      const res = await runSync({ manifestPath, apply: true, env: ENV, fetchImpl: listmonk.fetchImpl });
      assert.deepEqual(res.optedOut, [
        { email: 'a@example.test', listId: 10, reason: 'unsubscribed' },
        { email: 'a@example.test', listId: 20, reason: 'unsubscribed' },
      ]);
      assert.equal(listmonk.imports.length, 0);
    },
  );
});

/** Sync one existing contact into seg-a and return the fake Listmonk and the receipt. */
async function syncExisting({ on, status, row = {}, ...fakeOptions }) {
  const listmonk = createFakeListmonk({
    lists: [...LISTS, { id: 30, slug: 'double', optin: 'double' }],
    ...fakeOptions,
  });
  listmonk.seed('a@example.test', { on, status, name: 'Old', attribs: { tier: 'B', source: 'form' } });
  let receipt;
  await withTempManifest(
    [{ email: 'a@example.test', listSlug: 'seg-a', name: 'New', attribs: { tier: 'A' }, ...row }],
    async (manifestPath) => {
      receipt = await runSync({ manifestPath, apply: true, env: ENV, fetchImpl: listmonk.fetchImpl });
    },
  );
  return { listmonk, contact: listmonk.subscribers.get('a@example.test'), receipt };
}

test('runSync updates an existing contact in place and keeps their other lists and attributes', async () => {
  const { contact, listmonk, receipt } = await syncExisting({ on: { 20: 'confirmed' } });
  assert.deepEqual(contact.on, { 10: 'confirmed', 20: 'confirmed' });
  assert.deepEqual(contact.attribs, { tier: 'A', source: 'form' });
  assert.equal(contact.name, 'New');
  assert.equal(listmonk.imports.length, 0);
  assert.equal(receipt.receipts[0].updated, 1);
});

test('runSync keeps an unsubscribe that arrives between the read and the update', async () => {
  // Before the re-read, then in the last instant before the PUT itself.
  for (const [method, optedOut] of [['GET', 1], ['PUT', 0]]) {
    const { contact, receipt } = await syncExisting({
      on: { 10: 'confirmed' },
      onRequest: (m, url, fake) => {
        if (m === method && url.pathname === '/api/subscribers/1') {
          fake.subscribers.get('a@example.test').on[10] = 'unsubscribed';
        }
      },
    });
    assert.equal(contact.on[10], 'unsubscribed', method);
    assert.equal(receipt.optedOut.length, optedOut, method);
  }
});

test('runSync keeps a blocklisting that arrives just before the update', async () => {
  const { contact } = await syncExisting({
    on: { 10: 'confirmed' },
    onRequest: (method, url, fake) => {
      if (method === 'PUT') fake.subscribers.get('a@example.test').status = 'blocklisted';
    },
  });
  assert.equal(contact.status, 'blocklisted');
});

test('runSync never answers a pending opt-in on another list, and sends no opt-in email', async () => {
  const { contact, listmonk, receipt } = await syncExisting({ on: { 30: 'unconfirmed' } });
  assert.deepEqual(contact.on, { 10: 'confirmed', 30: 'unconfirmed' });
  assert.deepEqual(listmonk.optinEmails, []);
  assert.equal(contact.attribs.tier, 'B', 'left as it was');
  assert.equal(receipt.receipts[0].notRefreshed, 1);

  const plain = await syncExisting({ on: { 30: 'confirmed' } });
  assert.deepEqual(plain.listmonk.optinEmails, []);
});

test('importing an address that turns out to exist keeps its unsubscribe', async () => {
  const listmonk = createFakeListmonk({ lists: LISTS });
  listmonk.seed('a@example.test', { on: { 10: 'unsubscribed' } });
  await importNewSubscribers({
    baseUrl: ENV.LISTMONK_URL,
    authHeader: 'Basic x',
    listId: 10,
    subscribers: [validateRow({ email: 'a@example.test', listSlug: 'seg-a' }, 0)],
    dryRun: false,
    fetchImpl: listmonk.fetchImpl,
  });
  assert.equal(listmonk.imports.length, 1);
  assert.equal(listmonk.subscribers.get('a@example.test').on[10], 'unsubscribed');
});

test('runSync refuses an API user who cannot see every list and subscriber', async () => {
  const run = (permissions) => syncExisting({ on: {}, userRole: { id: 5, permissions } });
  await assert.rejects(run(['subscribers:get', 'lists:manage_all']), /cannot see every opt-out.*lacks subscribers:get_all$/);
  await assert.rejects(run(['subscribers:get_all', 'lists:get_all']), /lacks lists:manage_all$/);
  assert.equal((await run(['subscribers:get_all', 'lists:manage_all'])).receipt.receipts[0].updated, 1);
});

test('resolveConfiguredList accepts only the configured list, by id and name', () => {
  const lists = { data: { results: [{ id: 3, name: 'Tribal' }, { id: 4, name: 'Other' }] } };
  assert.equal(resolveConfiguredList(lists, { listId: 3, listName: 'Tribal' }), 3);
  assert.throws(() => resolveConfiguredList(lists, { listId: 4, listName: 'Tribal' }), /list 4 .* is "Other", not "Tribal"/);
  assert.throws(() => resolveConfiguredList(lists, { listId: 9, listName: 'Tribal' }), /no list 9/);
});

test('isEmailAddress rejects what Listmonk would skip', () => {
  for (const ok of ['a@b.test', 'first.last+tag@sub.b.test', "o'neil@b.test"]) assert.equal(isEmailAddress(ok), true, ok);
  const bad = ['', 'a', 'a@b', 'a b@c.test', 'a@b.test,c@d.test', 'Pat <a@b.test>', 'a..b@c.test', '.a@b.test', 'a.@b.test', 'a@.b.test', 'a@b.test.', null];
  for (const v of bad) assert.equal(isEmailAddress(v), false, String(v));
});

test('runSync --apply imports nothing when it cannot read who opted out', async () => {
  const listmonk = createFakeListmonk({ lists: LISTS });
  const answers = [
    [{ ok: false, status: 403, json: async () => ({}) }, /subscribers fetch failed \(403\)/],
    [{ ok: true, status: 200, json: async () => ({ data: {} }) }, /no results array/],
    [
      { ok: true, status: 200, json: async () => ({ data: { total: 1, results: [{ id: 1, email: 'a@example.test', status: 'enabled' }] } }) },
      /row without id, email, status or lists/,
    ],
    [{ ok: true, status: 200, json: async () => ({ data: { results: null } }) }, /no total/],
  ];
  await withTempManifest([{ email: 'a@example.test', listSlug: 'seg-a' }], async (manifestPath) => {
    for (const [answer, message] of answers) {
      const fetchImpl = async (url, init) =>
        url.includes('/api/subscribers?') ? answer : listmonk.fetchImpl(url, init);
      await assert.rejects(runSync({ manifestPath, apply: true, env: ENV, fetchImpl }), message);
    }
  });
  assert.equal(listmonk.imports.length, 0);
});

test('fetchSubscribers reads every page and stops if the server ignores paging', async () => {
  const listmonk = createFakeListmonk({ lists: LISTS, maxPerPage: 2 });
  for (let i = 0; i < 5; i++) listmonk.seed(`u${i}@example.test`, { on: { 10: 'confirmed' } });
  const opts = { baseUrl: ENV.LISTMONK_URL, authHeader: 'Basic x' };
  assert.equal((await fetchSubscribers({ ...opts, fetchImpl: listmonk.fetchImpl })).length, 5);
  assert.equal((await fetchSubscribers({ ...opts, listId: 20, fetchImpl: listmonk.fetchImpl })).length, 0);

  const stuck = (url, init) => listmonk.fetchImpl(url.replace(/page=\d+&/, 'page=1&'), init);
  await assert.rejects(fetchSubscribers({ ...opts, fetchImpl: stuck }), /did not advance/);
});

test('fetchSubscribers reads again when a deletion mid-read hides someone', async () => {
  let deletions = 1;
  const listmonk = createFakeListmonk({
    lists: LISTS,
    maxPerPage: 2,
    onRequest: (_method, url, fake) => {
      // Reads are newest first, so removing the newest shifts u2 onto the page already read.
      if (url.searchParams.get('page') === '2' && deletions-- > 0) {
        fake.subscribers.delete([...fake.subscribers.keys()].at(-1));
      }
    },
  });
  const opts = { baseUrl: ENV.LISTMONK_URL, authHeader: 'Basic x', fetchImpl: listmonk.fetchImpl };
  for (let i = 0; i < 5; i++) listmonk.seed(`u${i}@example.test`, { on: { 10: 'unsubscribed' } });
  assert.deepEqual((await fetchSubscribers(opts)).map((s) => s.email).sort(), [...listmonk.subscribers.keys()].sort());

  for (let i = 5; i < 12; i++) listmonk.seed(`u${i}@example.test`);
  deletions = 99;
  await assert.rejects(fetchSubscribers(opts), /incomplete 3 times/);
});

test('fetchSubscribers fails when Listmonk counts more people than it returns', async () => {
  const listmonk = createFakeListmonk({ lists: LISTS });
  listmonk.seed('a@example.test');
  const fetchImpl = async (url, init) => {
    const body = await (await listmonk.fetchImpl(url, init)).json();
    return { ok: true, status: 200, json: async () => ({ data: { ...body.data, total: 2 } }) };
  };
  await assert.rejects(fetchSubscribers({ baseUrl: ENV.LISTMONK_URL, authHeader: 'Basic x', fetchImpl }), /incomplete/);
});

test('runSync --apply throws before any import if any list slug is missing', async () => {
  const listmonk = createFakeListmonk({ lists: LISTS });
  await withTempManifest(
    [
      { email: 'a@example.test', listSlug: 'seg-a' },
      { email: 'b@example.test', listSlug: 'missing-slug' },
    ],
    (manifestPath) =>
      assert.rejects(
        runSync({ manifestPath, apply: true, env: ENV, fetchImpl: listmonk.fetchImpl }),
        /list slug not found in Listmonk: missing-slug/,
      ),
  );
  assert.equal(listmonk.imports.length, 0);
});

test('importNewSubscribers polls GET /api/import/subscribers until finished', async () => {
  const subs = [validateRow({ email: 'u@example.test', listSlug: 'seg' }, 0)];
  let polls = 0;
  await importNewSubscribers({
    baseUrl: 'https://listmonk.test',
    authHeader: 'Basic x',
    listId: 1,
    subscribers: subs,
    dryRun: false,
    pollIntervalMs: 0,
    fetchImpl: async (_url, init) => {
      if (init.method === 'POST') {
        return { status: 200, json: async () => ({ data: { status: 'running' } }) };
      }
      polls++;
      return {
        status: 200,
        json: async () => ({ data: { status: polls < 2 ? 'running' : 'finished' } }),
      };
    },
  });
  assert.equal(polls, 2);
});

test('importNewSubscribers throws if import job status is failed', async () => {
  const subs = [validateRow({ email: 'u@example.test', listSlug: 'seg' }, 0)];
  await assert.rejects(
    () =>
      importNewSubscribers({
        baseUrl: 'https://listmonk.test',
        authHeader: 'Basic x',
        listId: 1,
        subscribers: subs,
        dryRun: false,
        pollIntervalMs: 0,
        fetchImpl: async (_url, init) => {
          if (init.method === 'POST') {
            return { status: 200, json: async () => ({}) };
          }
          return { status: 200, json: async () => ({ data: { status: 'failed' } }) };
        },
      }),
    /import job failed/,
  );
});
