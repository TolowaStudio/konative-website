import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  groupByList,
  listSlugIndex,
  parseArgs,
  runSync,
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
  assert.match(csv, /^email,name,status,attributes/);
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
    fetchImpl: async (_url, init) => {
      if (init.method === 'POST') posts++;
      return { status: 200, json: async () => ({ data: { status: 'finished' } }) };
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

test('runSync dry-run fetches lists but does not import', async () => {
  const calls = [];
  await withTempManifest([{ email: 'a@example.test', listSlug: 'seg-a' }], async (manifestPath) => {
    const res = await runSync({
      manifestPath,
      apply: false,
      env: { LISTMONK_URL: 'https://listmonk.test', LISTMONK_USER: 'u', LISTMONK_PASSWORD: 'p' },
      fetchImpl: async (url, init) => {
        calls.push({ url, method: init.method });
        return {
          status: 200,
          json: async () => ({ data: { results: [{ id: 10, slug: 'seg-a' }] } }),
        };
      },
    });
    assert.equal(res.dryRun, true);
    assert.equal(res.totalRows, 1);
    assert.deepEqual(res.lists, ['seg-a']);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/api\/lists$/);
  });
});

test('runSync --apply resolves all slugs and imports', async () => {
  const calls = [];
  await withTempManifest(
    [
      { email: 'a@example.test', listSlug: 'seg-a' },
      { email: 'b@example.test', listSlug: 'seg-b' },
    ],
    async (manifestPath) => {
      const res = await runSync({
        manifestPath,
        apply: true,
        env: { LISTMONK_URL: 'https://listmonk.test', LISTMONK_USER: 'u', LISTMONK_PASSWORD: 'p' },
        fetchImpl: async (url, init) => {
          calls.push({ url, method: init.method });
          if (url.endsWith('/api/lists')) {
            return {
              status: 200,
              json: async () => ({
                data: {
                  results: [
                    { id: 10, slug: 'seg-a' },
                    { id: 20, slug: 'seg-b' },
                  ],
                },
              }),
            };
          }
          return { status: 200, json: async () => ({ data: { status: 'none' } }) };
        },
      });
      assert.equal(res.dryRun, false);
      assert.equal(res.receipts.length, 2);
      assert.equal(
        calls.filter((c) => c.method === 'POST' && c.url.endsWith('/api/import/subscribers')).length,
        2,
      );
    },
  );
});

test('runSync --apply throws before any import if any list slug is missing', async () => {
  const calls = [];
  await withTempManifest(
    [
      { email: 'a@example.test', listSlug: 'seg-a' },
      { email: 'b@example.test', listSlug: 'missing-slug' },
    ],
    async (manifestPath) => {
      await assert.rejects(
        () =>
          runSync({
            manifestPath,
            apply: true,
            env: {
              LISTMONK_URL: 'https://listmonk.test',
              LISTMONK_USER: 'u',
              LISTMONK_PASSWORD: 'p',
            },
            fetchImpl: async (url, init) => {
              calls.push({ url, method: init.method });
              return {
                status: 200,
                json: async () => ({ data: { results: [{ id: 10, slug: 'seg-a' }] } }),
              };
            },
          }),
        /list slug not found in Listmonk: missing-slug/,
      );
      assert.equal(calls.filter((c) => c.url.endsWith('/api/import/subscribers')).length, 0);
    },
  );
});

test('upsertSubscribers polls GET /api/import/subscribers until finished', async () => {
  const subs = [validateRow({ email: 'u@example.test', listSlug: 'seg' }, 0)];
  let polls = 0;
  await upsertSubscribers({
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

test('upsertSubscribers throws if import job status is failed', async () => {
  const subs = [validateRow({ email: 'u@example.test', listSlug: 'seg' }, 0)];
  await assert.rejects(
    () =>
      upsertSubscribers({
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
test('upsertSubscribers rejects when status poll returns 200 with non-JSON body', async () => {
  const subs = [validateRow({ email: 'u@example.test', listSlug: 'seg' }, 0)];
  let posts = 0;
  await assert.rejects(
    () =>
      upsertSubscribers({
        baseUrl: 'https://listmonk.test',
        authHeader: 'Basic x',
        listId: 1,
        subscribers: subs,
        dryRun: false,
        batchSize: 1,
        pollIntervalMs: 0,
        fetchImpl: async (_url, init) => {
          if (init.method === 'POST') {
            posts += 1;
            return { status: 200, json: async () => ({}) };
          }
          return {
            status: 200,
            json: async () => {
              throw new SyntaxError('Unexpected token < in JSON');
            },
          };
        },
      }),
    /import status unreadable/,
  );
  assert.equal(posts, 1);
});

test('upsertSubscribers rejects when status poll JSON has no status field', async () => {
  const subs = [validateRow({ email: 'u@example.test', listSlug: 'seg' }, 0)];
  await assert.rejects(
    () =>
      upsertSubscribers({
        baseUrl: 'https://listmonk.test',
        authHeader: 'Basic x',
        listId: 1,
        subscribers: subs,
        dryRun: false,
        pollIntervalMs: 0,
        fetchImpl: async (_url, init) =>
          init.method === 'POST'
            ? { status: 200, json: async () => ({}) }
            : { status: 200, json: async () => ({ data: {} }) },
      }),
    /import status unreadable/,
  );
});
