import assert from 'node:assert/strict';
import test from 'node:test';

import {
  groupByList,
  listSlugIndex,
  parseArgs,
  subscribersToImportCsv,
  upsertSubscribers,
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
  assert.match(csv, /^email,name,status,attribs/);
  assert.match(csv, /u@example\.test,User,enabled,\{\}/);
});

test('upsertSubscribers apply posts multipart CSV import params', async () => {
  let sawMultipart = false;
  let paramsJson = null;
  let fileBody = '';
  const res = await upsertSubscribers({
    baseUrl: 'https://listmonk.test',
    authHeader: 'Basic x',
    listId: 12,
    subscribers: [validateRow({ email: 'u@example.test', listSlug: 'seg', name: 'U' }, 0)],
    dryRun: false,
    batchSize: 50,
    fetchImpl: async (_url, init) => {
      sawMultipart = init.body instanceof FormData;
      if (init.body instanceof FormData) {
        paramsJson = init.body.get('params');
        const file = init.body.get('file');
        if (file && typeof file === 'object' && 'text' in file) {
          fileBody = await file.text();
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
    overwrite: true,
  });
  assert.match(fileBody, /u@example\.test/);
  assert.equal(res.dryRun, false);
  assert.equal(res.batches, 1);
});

test('upsertSubscribers apply splits batches', async () => {
  let posts = 0;
  const subs = Array.from({ length: 3 }, (_, i) =>
    validateRow({ email: `u${i}@example.test`, listSlug: 'seg' }, i),
  );
  await upsertSubscribers({
    baseUrl: 'https://listmonk.test',
    authHeader: 'Basic x',
    listId: 1,
    subscribers: subs,
    dryRun: false,
    batchSize: 2,
    fetchImpl: async () => {
      posts++;
      return { status: 200, json: async () => ({}) };
    },
  });
  assert.equal(posts, 2);
});

test('upsertSubscribers dry-run does not call fetch', async () => {
  let called = 0;
  const res = await upsertSubscribers({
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