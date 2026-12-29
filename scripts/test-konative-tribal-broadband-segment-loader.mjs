import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  applyDuplicateAndCompanyCaps,
  assignTiers,
  classifyOutreachTier,
  neverbounceVerifyEmails,
} from './konative-outreach-tier.mjs';
import { resolveListmonkEnv } from './listmonk-phase-env.mjs';
import {
  assertOutputOutsideRepo,
  buildExportRows,
  compareReadBack,
  fetchAllPeople,
  filterSuppressedRows,
  loadConfig,
  runCheck,
  runExportOrLoad,
  summarizeSegment,
  toListmonkManifest,
} from './konative-tribal-broadband-segment-loader.mjs';
import { createFakeListmonk, createFakeTwenty } from './konative-test-fakes.mjs';
import { fetchSuppression } from './twenty-suppression.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('summarizeSegment matches prime segment shape', () => {
  const people = Array.from({ length: 925 }, (_, i) => ({
    emails: { primaryEmail: `u${i}@tribe.test` },
    company: { id: `c${i % 207}` },
  }));
  const summary = summarizeSegment({
    people,
    totalCount: 925,
    companyStats: { totalCount: 228, withPeople: 207, withoutPeople: 21 },
  });
  assert.equal(summary.companiesTotal, 228);
  assert.equal(summary.companiesWithPeople, 207);
  assert.equal(summary.peopleWithPrimaryEmail, 925);
});

test('buildExportRows excludes people at companies without linked people', () => {
  const companyIdsWithPeople = new Set(['has-people']);
  const people = [
    {
      id: 'p1',
      emails: { primaryEmail: 'ok@tribe.test' },
      company: { id: 'has-people', name: 'A' },
      name: { firstName: 'A' },
    },
    {
      id: 'p2',
      emails: { primaryEmail: 'skip@tribe.test' },
      company: { id: 'no-people-co', name: 'B' },
      name: { firstName: 'B' },
    },
    { id: 'p3', emails: {}, company: { id: 'has-people' } },
  ];
  const rows = buildExportRows(people, companyIdsWithPeople);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, 'ok@tribe.test');
});

test('filterSuppressedRows removes Twenty-suppressed addresses', () => {
  const rows = [{ email: 'a@x.test' }, { email: 'b@x.test' }];
  const { kept, rejected } = filterSuppressedRows(rows, { emails: new Set(['b@x.test']), personIds: new Set() });
  assert.equal(kept.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].rejectReason, 'twenty_suppression');
});

test('assignTiers marks webmail and duplicates as Tier C', () => {
  const tiered = assignTiers([
    {
      email: 'lead@tribal-nation.gov',
      name: 'Ada Lovelace',
      jobTitle: 'Broadband Director',
      companyId: 'c1',
      verificationResult: 'valid',
    },
    { email: 'ada@gmail.com', name: 'Ada Lovelace', jobTitle: 'Director', companyId: 'c1' },
    { email: 'info@tribal-nation.gov', name: 'Office', jobTitle: 'IT', companyId: 'c2' },
    {
      email: 'dup@tribal-nation.gov',
      name: 'One',
      jobTitle: 'IT',
      companyId: 'c3',
      verificationResult: 'valid',
    },
    { email: 'dup@tribal-nation.gov', name: 'Two', jobTitle: 'IT', companyId: 'c4' },
  ]);
  const byEmail = Object.fromEntries(tiered.map((r) => [r.email, r.tier]));
  assert.equal(byEmail['lead@tribal-nation.gov'], 'A');
  assert.equal(byEmail['ada@gmail.com'], 'C');
  assert.equal(byEmail['info@tribal-nation.gov'], 'C');
  const dups = tiered.filter((r) => r.email === 'dup@tribal-nation.gov');
  assert.equal(dups.length, 2);
  assert.equal(dups[0].tier, 'A');
  assert.equal(dups[1].tier, 'C');
});

test('classifyOutreachTier: verified valid + named + titled is Tier A', () => {
  const r = classifyOutreachTier({
    email: 'director@tribe.gov',
    name: 'Pat Smith',
    jobTitle: 'Director',
    verificationResult: 'valid',
  });
  assert.equal(r.tier, 'A');
});

test('classifyOutreachTier: unverified named + titled is Tier B not A', () => {
  const r = classifyOutreachTier({
    email: 'director@tribe.gov',
    name: 'Pat Smith',
    jobTitle: 'Director',
  });
  assert.equal(r.tier, 'B');
  assert.equal(r.reason, 'unverified');
});

test('toListmonkManifest excludes Tier C and carries tier attribs', () => {
  const manifest = toListmonkManifest(
    [
      { email: 'a@x.test', name: 'A', tier: 'A', tierReason: 'ok', companyId: '1', companyName: 'Co', twentyPersonId: 'p1', jobTitle: 'Director' },
      { email: 'b@x.test', name: 'B', tier: 'C', tierReason: 'webmail' },
    ],
    'konative-tribal-broadband-twenty',
  );
  assert.equal(manifest.length, 1);
  assert.equal(manifest[0].attribs.tier, 'A');
});

test('classifyOutreachTier catchall is Tier B', () => {
  const r = classifyOutreachTier({
    email: 'x@agency.gov',
    name: 'Pat Smith',
    jobTitle: 'Director',
    verificationResult: 'catchall',
  });
  assert.equal(r.tier, 'B');
});

test('applyDuplicateAndCompanyCaps enforces two contacts per company', () => {
  const rows = [
    { email: 'a1@c.test', companyId: 'co' },
    { email: 'a2@c.test', companyId: 'co' },
    { email: 'a3@c.test', companyId: 'co' },
  ];
  const out = applyDuplicateAndCompanyCaps(rows.map((r) => ({ ...r, tier: 'A' })));
  const third = out.find((r) => r.email === 'a3@c.test');
  assert.equal(third.tier, 'C');
});

test('applyDuplicateAndCompanyCaps: Tier C rows do not consume company cap', () => {
  const out = applyDuplicateAndCompanyCaps([
    { email: 'info@tribe.gov', companyId: 'c1', tier: 'C', tierFlags: ['role_account'] },
    { email: 'user@gmail.com', companyId: 'c1', tier: 'C', tierFlags: ['personal_webmail'] },
    { email: 'director@tribe.gov', companyId: 'c1', tier: 'A', tierFlags: [] },
  ]);
  assert.equal(out.find((r) => r.email === 'director@tribe.gov').tier, 'A');
});

test('applyDuplicateAndCompanyCaps prioritizes Tier A over Tier B for company cap', () => {
  const out = applyDuplicateAndCompanyCaps([
    { email: 'b1@c.test', companyId: 'co', tier: 'B', tierFlags: ['no_title'] },
    { email: 'b2@c.test', companyId: 'co', tier: 'B', tierFlags: ['no_title'] },
    { email: 'a1@c.test', companyId: 'co', tier: 'A', tierFlags: [] },
  ]);
  assert.equal(out.find((r) => r.email === 'a1@c.test').tier, 'A');
  assert.equal(out.find((r) => r.email === 'b1@c.test').tier, 'B');
  assert.equal(out.find((r) => r.email === 'b2@c.test').tier, 'C');
  assert.equal(out.find((r) => r.email === 'b2@c.test').tierReason, 'company_cap_exceeded');
});

test('neverbounceVerifyEmails returns per-address results and keeps key and address out of the URL', async () => {
  const urls = [];
  const map = await neverbounceVerifyEmails('test-key', ['a@x.test', 'b@x.test'], async (url, init) => {
    urls.push(String(url));
    const body = JSON.parse(init.body);
    assert.equal(init.method, 'POST');
    assert.equal(body.key, 'test-key');
    return {
      ok: true,
      json: async () => ({ status: 'success', result: body.email === 'a@x.test' ? 'valid' : 'catchall' }),
    };
  });
  assert.deepEqual(urls, Array(2).fill('https://api.neverbounce.com/v4/single/check'));
  assert.equal(map.get('a@x.test')?.result, 'valid');
  assert.equal(map.get('b@x.test')?.result, 'catchall');
});

test('neverbounceVerifyEmails errors name neither the address nor the key', async () => {
  const replies = [
    { ok: false, status: 500 },
    { ok: true, json: async () => ({ status: 'auth_failure', message: 'bad key test-key for a@x.test' }) },
  ];
  for (const reply of replies) {
    await assert.rejects(
      neverbounceVerifyEmails('test-key', ['a@x.test'], async () => reply),
      (e) => /NeverBounce/.test(e.message) && !/a@x\.test|test-key/.test(e.message),
    );
  }
});

test('fetchSuppression returns normalized emails from GraphQL pages', async () => {
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    const q = body.query;
    if (q.includes('doNotContact')) {
      return {
        ok: true,
        json: async () => ({
          data: {
            people: {
              pageInfo: { hasNextPage: false },
              edges: [
                {
                  node: {
                    doNotContact: true,
                    mailable: true,
                    outreachStatus: 'ACTIVE',
                    emails: { primaryEmail: 'Blocked@Example.com' },
                  },
                },
              ],
            },
          },
        }),
      };
    }
  if (q.includes('konative-suppression')) {
      return {
        ok: true,
        json: async () => ({
          data: { notes: { pageInfo: { hasNextPage: false }, edges: [] } },
        }),
      };
    }
    throw new Error('unexpected query');
  };
  const { emails: set } = await fetchSuppression({
    baseUrl: 'https://crm.test',
    token: 'tok',
    fetchImpl,
  });
  assert.equal(set.has('blocked@example.com'), true);
});

const contact = (email, over = {}) => ({
  id: `id-${email}`,
  emails: { primaryEmail: email },
  company: { id: `co-${email}`, name: 'Nation' },
  name: { firstName: 'Dee', lastName: 'Rector' },
  jobTitle: 'Director',
  doNotContact: false,
  mailable: true,
  outreachStatus: 'NOT_CONTACTED',
  ...over,
});

test('the suppression query sent to Twenty finds every live suppression marker', async () => {
  // The fake applies the filter in the request, so dropping any clause or status from
  // suppressedPeopleQuery loses that person here.
  const twenty = createFakeTwenty({
    otherPeople: [
      contact('do-not-contact@tribe.test', { doNotContact: true }),
      contact('bounced@tribe.test', { mailable: false }),
      contact('opted-out@tribe.test', { outreachStatus: 'OPTED_OUT' }),
      contact('queued@tribe.test', { outreachStatus: 'QUEUED' }),
      contact('fine@tribe.test'),
    ],
    julyBulkPeople: [contact('july@tribe.test')],
  });
  const { emails, personIds } = await fetchSuppression({ baseUrl: 'https://crm.test', token: 't', fetchImpl: twenty.fetchImpl });
  assert.equal(personIds.size, 5);
  assert.deepEqual([...emails].sort(), [
    'bounced@tribe.test',
    'do-not-contact@tribe.test',
    'july@tribe.test',
    'opted-out@tribe.test',
    'queued@tribe.test',
  ]);
});

test('the script suppression filter matches the shared check in web/', () => {
  const read = (path) => readFileSync(join(REPO_ROOT, path), 'utf8');
  const web = read('web/src/lib/outreach/suppression.ts');
  const script = read('scripts/twenty-suppression.mjs');
  const statuses = (src, name) =>
    src.match(new RegExp(`${name} = \\[([^\\]]*)\\]`))[1].match(/[A-Z_]+/g);
  const queryBody = (src) => src.match(/function suppressedPeopleQuery[^]*?return (`[^]*?`);/)[1];
  for (const name of ['TWENTY_SUPPRESSION_STATUS_FILTER', 'SUPPRESSED_OUTREACH_STATUSES']) {
    assert.deepEqual(statuses(script, name), statuses(web, name), name);
  }
  // The loader also asks for the person id; the filter and the rest must be the same.
  assert.equal(queryBody(script).replace('node { id emails', 'node { emails'), queryBody(web));
});

test('fetchSuppression fails closed when Twenty rejects the query', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ errors: [{ message: 'bad enum' }] }) });
  await assert.rejects(
    fetchSuppression({ baseUrl: 'https://crm.test', token: 't', fetchImpl }),
    /suppression-source-error/,
  );
});

test('filterSuppressedRows rejects BOUNCED addresses from suppression set', () => {
  const rows = [{ email: 'bounced@tribe.gov' }, { email: 'ok@tribe.gov' }];
  const { kept, rejected } = filterSuppressedRows(rows, { emails: new Set(['bounced@tribe.gov']), personIds: new Set() });
  assert.equal(kept.length, 1);
  assert.equal(kept[0].email, 'ok@tribe.gov');
  assert.equal(rejected[0].rejectReason, 'twenty_suppression');
});

test('resolveListmonkEnv prefers explicit env vars', () => {
  const lm = resolveListmonkEnv(
    {
      LISTMONK_URL: 'https://lm.test',
      LISTMONK_USER: 'u',
      LISTMONK_PASSWORD: 'p',
    },
    { spawn: () => ({ status: 1 }) },
  );
  assert.equal(lm.baseUrl, 'https://lm.test');
});

test('runCheck reports ok when segment counts match config', async () => {
  const config = loadConfig();
  const people = Array.from({ length: config.twenty.expectedPeople }, (_, i) => ({
    emails: { primaryEmail: `u${i}@tribe.test` },
    company: { id: `c${i % config.twenty.expectedCompaniesWithPeople}` },
    name: { firstName: 'U' },
  }));
  const companies = [
    ...Array.from({ length: config.twenty.expectedCompaniesWithPeople }, (_, i) => ({
      id: `c${i}`,
      people: { edges: [{ node: { id: 'p' } }] },
    })),
    ...Array.from({ length: config.twenty.expectedCompanies - config.twenty.expectedCompaniesWithPeople }, (_, i) => ({
      id: `empty${i}`,
      people: { edges: [] },
    })),
  ];
  const prev = process.env.TWENTY_API_TOKEN;
  process.env.TWENTY_API_TOKEN = 'test-token';
  try {
    const result = await runCheck(config, {
      baseUrl: 'https://crm.test',
      fetchImpl: createFakeTwenty({ segmentPeople: people, companies }).fetchImpl,
    });
    assert.equal(result.ok, true);
    assert.equal(result.drift.length, 0);
  } finally {
    if (prev === undefined) delete process.env.TWENTY_API_TOKEN;
    else process.env.TWENTY_API_TOKEN = prev;
  }
});

test('resolveListmonkEnv ignores the retired base_url stored in the Phase secret', () => {
  const secret = { username: 'u', password: 'p', base_url: 'https://dead.railway.test' };
  const lm = resolveListmonkEnv({}, { spawn: () => ({ status: 0, stdout: JSON.stringify(secret) }) });
  assert.equal(lm.baseUrl, 'https://listmonk.tolowastudio.com');
});

test('resolveListmonkEnv never mixes one server with the credentials of another', () => {
  const spawn = () => assert.fail('must not read the estate credentials');
  const all = { LISTMONK_URL: 'https://lm.test', LISTMONK_USER: 'u', LISTMONK_PASSWORD: 'p' };
  for (const name of Object.keys(all)) {
    const { [name]: only, ...rest } = all;
    assert.throws(() => resolveListmonkEnv(rest, { spawn }), new RegExp(`missing ${name}$`));
    assert.throws(() => resolveListmonkEnv({ [name]: only }, { spawn }), /Set all of/);
  }
  assert.throws(() => resolveListmonkEnv({}, { spawn, requireExplicit: true }), /--apply has no default host/);
  assert.throws(() => resolveListmonkEnv({ ...all, LISTMONK_URL: 'lm.test' }, { spawn }), /full http\(s\) URL/);
});

test('fetchAllPeople fails when Twenty returns fewer people than it counts', async () => {
  const people = { totalCount: 2, pageInfo: { hasNextPage: false }, edges: [{ node: { id: 'p1' } }] };
  const fetchImpl = async () => ({ ok: true, json: async () => ({ data: { people } }) });
  await assert.rejects(fetchAllPeople('https://crm.test', 't', fetchImpl), /returned 1 of 2 people/);
});

const LIST = { id: 3, name: loadConfig().listmonk.listName };
const ON_LIST = { [LIST.id]: 'confirmed' };

/**
 * Run `load` against the fakes. Returns the receipt or the error, plus a reader for the
 * private files. onVerify runs before each NeverBounce answer; pass outputDir to share one
 * folder between runs.
 */
async function load({ people, otherPeople = [], listmonk, apply = true, verdicts = null, onVerify = () => {}, outputDir: sharedDir, env: envOver }) {
  const twenty = createFakeTwenty({
    segmentPeople: people,
    otherPeople,
    companies: people.map((p) => ({ id: p.company.id, people: { edges: [{ node: { id: p.id } }] } })),
  });
  const verified = [];
  const fetchImpl = async (url, init) => {
    const { hostname } = new URL(url);
    if (hostname === 'crm.test') return twenty.fetchImpl(url, init);
    if (hostname === 'listmonk.test') return listmonk.fetchImpl(url, init);
    if (hostname === 'api.neverbounce.com' && verdicts) {
      const { email } = JSON.parse(init.body);
      onVerify(email);
      verified.push(email);
      return { ok: true, json: async () => ({ status: 'success', result: verdicts[email] }) };
    }
    throw new Error(`unexpected fetch ${hostname}`);
  };
  const env = {
    TWENTY_API_TOKEN: 'test-token',
    LISTMONK_URL: 'https://listmonk.test',
    LISTMONK_USER: 'u',
    LISTMONK_PASSWORD: 'p',
    ...envOver,
  };
  const prev = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  const outputDir = sharedDir ?? mkdtempSync(join(tmpdir(), 'kon56-segment-'));
  const file = (name) =>
    existsSync(join(outputDir, name)) ? JSON.parse(readFileSync(join(outputDir, name), 'utf8')) : null;
  const lines = (name) =>
    existsSync(join(outputDir, name))
      ? readFileSync(join(outputDir, name), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
      : [];
  try {
    const outcome = await runExportOrLoad(
      {
        command: 'load',
        outputDir,
        apply,
        runNeverbounce: Boolean(verdicts),
        configPath: join(REPO_ROOT, 'config/konative-tribal-broadband-listmonk.json'),
        baseUrl: 'https://crm.test',
        tokenSecret: null,
      },
      { fetchImpl, neverbounceKey: 'nb-key', verifyPauseMs: 0 },
    ).then((receipt) => ({ receipt }), (error) => ({ error }));
    return {
      ...outcome,
      verified,
      savedReceipt: file('load-receipt.json'),
      diff: file('read-back-diff.json'),
      optOuts: file('listmonk-opt-outs.json'),
      unsubscribed: lines('listmonk-unsubscribed.jsonl'),
      suppressionRejects: file('suppression-rejects.json'),
      report: file('verification-report.json'),
    };
  } finally {
    if (!sharedDir) rmSync(outputDir, { recursive: true, force: true });
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('load --apply: read-back matches the export and the receipt holds no addresses', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST] });
  const people = [contact('a@tribe.test'), contact('b@tribe.test'), contact('info@tribe.test')];
  const { receipt } = await load({ people, listmonk });
  assert.equal(receipt.sendableRows, 2, 'the role account is Tier C');
  assert.deepEqual(receipt.readBack, {
    listId: 3, ok: true, expected: 2, subscriber_count: 2, missing: 0, unexpected: 0,
  });
  assert.equal(receipt.listmonkHost, 'listmonk.test');
  assert.doesNotMatch(JSON.stringify(receipt), /@/);
});

test('load --apply fails when Listmonk silently drops a row', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST], dropOnImport: (e) => e === 'b@tribe.test' });
  const { error, savedReceipt, diff } = await load({
    people: [contact('a@tribe.test'), contact('b@tribe.test')],
    listmonk,
  });
  assert.match(error.message, /List 3 read-back does not match the load: expected 2, found 1 \(1 missing, 0 unexpected\)/);
  assert.doesNotMatch(error.message, /@/);
  assert.equal(savedReceipt.readBack.ok, false, 'the receipt is still written');
  assert.deepEqual(diff, { missing: ['b@tribe.test'], unexpected: [] });
});

test('load --apply fails when List 3 stays at 0', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST], dropOnImport: () => true });
  const { error } = await load({ people: [contact('a@tribe.test')], listmonk });
  assert.match(error.message, /expected 1, found 0 \(1 missing, 0 unexpected\)/);
});

test('load --apply fails on a stale mailable row even when the count is equal', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST], dropOnImport: (e) => e === 'b@tribe.test' });
  listmonk.seed('stale@tribe.test', { on: ON_LIST });
  const { error, diff } = await load({
    people: [contact('a@tribe.test'), contact('b@tribe.test')],
    listmonk,
  });
  assert.match(error.message, /expected 2, found 2 \(1 missing, 1 unexpected\)/);
  assert.deepEqual(diff.unexpected, ['stale@tribe.test']);
});

test('load --apply twice is idempotent: same members, tiers refreshed, no duplicates', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST] });
  const people = Array.from({ length: 120 }, (_, i) => contact(`u${i}@tribe.test`));
  const first = await load({ people, listmonk });
  const members = [...listmonk.subscribers.keys()];
  assert.equal(listmonk.subscribers.get('u0@tribe.test').attribs.tier, 'B', 'unverified');

  // The second run verifies: u0 comes back valid (Tier A), the rest catch-all (Tier B).
  const verdicts = Object.fromEntries(people.map((p) => [p.emails.primaryEmail, 'catchall']));
  verdicts['u0@tribe.test'] = 'valid';
  const second = await load({ people, listmonk, verdicts });
  assert.deepEqual([...listmonk.subscribers.keys()], members);
  assert.deepEqual(second.receipt.readBack, first.receipt.readBack);
  assert.equal(second.receipt.readBack.subscriber_count, 120, 'read past the 50-per-page cap');
  assert.equal(listmonk.subscribers.get('u0@tribe.test').attribs.tier, 'A');
  assert.equal(listmonk.subscribers.get('u1@tribe.test').attribs.tier, 'B');
});

test('load --apply never emails someone who opted out of any Konative list', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST] });
  listmonk.seed('left@tribe.test', { on: { 3: 'unsubscribed' } });
  listmonk.seed('blocked@tribe.test', { status: 'blocklisted' });
  listmonk.seed('other-list@tribe.test', { on: { 9: 'unsubscribed' } });
  listmonk.seed('left-other@tribe.test', { on: { 3: 'confirmed', 9: 'unsubscribed' } });
  const { receipt, optOuts, unsubscribed } = await load({
    people: ['left', 'blocked', 'other-list', 'left-other', 'new'].map((n) => contact(`${n}@tribe.test`)),
    listmonk,
  });
  assert.equal(listmonk.subscribers.get('left@tribe.test').on[3], 'unsubscribed');
  assert.equal(listmonk.subscribers.get('other-list@tribe.test').on[3], undefined);
  assert.equal(listmonk.subscribers.get('left-other@tribe.test').on[3], 'unsubscribed', 'was still mailable');
  assert.deepEqual(unsubscribed.map((u) => [u.email, u.reason, u.listId, u.applied]), [
    ['left-other@tribe.test', 'unsubscribed', 3, true],
  ]);
  assert.deepEqual(listmonk.imports.flatMap((i) => i.emails), ['new@tribe.test']);
  assert.equal(receipt.listmonkOptOutsExcluded, 4);
  assert.deepEqual(optOuts.map((o) => [o.email, o.reason]), [
    ['left@tribe.test', 'unsubscribed'],
    ['blocked@tribe.test', 'subscriber_blocklisted'],
    ['other-list@tribe.test', 'unsubscribed'],
    ['left-other@tribe.test', 'unsubscribed'],
  ]);
  assert.equal(receipt.readBack.ok, true);
  assert.equal(receipt.readBack.expected, 1);
});

test('load --apply keeps an unsubscribe that arrives after its first read (finding 1)', async () => {
  // On each write request, someone already loaded leaves List 3 or another Konative list.
  for (const left of [3, 9]) {
    let done = false;
    const listmonk = createFakeListmonk({
      lists: [LIST],
      onRequest: (method, url, fake) => {
        if (done || method !== 'PUT' || !/^\/api\/subscribers\/\d+$/.test(url.pathname)) return;
        done = true;
        for (const email of ['a@tribe.test', 'b@tribe.test']) fake.subscribers.get(email).on[left] = 'unsubscribed';
      },
    });
    for (const email of ['a@tribe.test', 'b@tribe.test']) listmonk.seed(email, { on: { ...ON_LIST, 9: 'confirmed' } });
    const { receipt } = await load({
      people: ['a', 'b', 'c'].map((n) => contact(`${n}@tribe.test`)),
      listmonk,
    });
    assert.equal(done, true);
    assert.equal(listmonk.subscribers.get('a@tribe.test').on[3], 'unsubscribed', `left ${left}`);
    assert.equal(listmonk.subscribers.get('b@tribe.test').on[3], 'unsubscribed', `left ${left}`);
    assert.equal(listmonk.subscribers.get('c@tribe.test').on[3], 'confirmed');
    if (left === 9) assert.equal(receipt.readBack.expected, 1);
  }
});

test('load --apply unsubscribes a List 3 member marked in Twenty since the last load (finding 2)', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST] });
  const people = ['stop', 'moved', 'ok'].map((n) => contact(`${n}@tribe.test`));
  assert.equal((await load({ people, listmonk })).receipt.optOutsOnList.total, 0);

  people[0].doNotContact = true;
  // Opted out after their primary address changed: only the person id still matches.
  Object.assign(people[1], { outreachStatus: 'OPTED_OUT', emails: { primaryEmail: 'moved-new@tribe.test' } });
  const dry = await load({ people, listmonk, apply: false });
  assert.equal(dry.receipt.optOutsOnList.total, 2);
  assert.deepEqual(dry.unsubscribed.map((u) => u.applied), [false, false]);
  assert.equal(listmonk.subscribers.get('stop@tribe.test').on[3], 'confirmed', 'a dry run writes nothing');

  const { receipt, unsubscribed } = await load({ people, listmonk });
  assert.equal(listmonk.subscribers.get('stop@tribe.test').on[3], 'unsubscribed');
  assert.equal(listmonk.subscribers.get('moved@tribe.test').on[3], 'unsubscribed');
  assert.equal(listmonk.subscribers.get('ok@tribe.test').on[3], 'confirmed');
  assert.deepEqual(receipt.optOutsOnList, { total: 2, byReason: { twenty_suppression: 2 } });
  assert.deepEqual(unsubscribed.map((u) => u.email).sort(), ['moved@tribe.test', 'stop@tribe.test']);
  assert.equal(receipt.readBack.ok, true);
});

test('a load that fails part-way has already taken known opt-outs off List 3', async () => {
  const listmonk = createFakeListmonk({
    lists: [LIST],
    onRequest: (method, url) => {
      if (method === 'POST' && url.pathname === '/api/import/subscribers') throw new Error('import down');
    },
  });
  listmonk.seed('stop@tribe.test', { on: ON_LIST });
  const { error } = await load({
    people: [contact('stop@tribe.test', { doNotContact: true }), contact('new@tribe.test')],
    listmonk,
  });
  assert.match(error.message, /import down/);
  assert.equal(listmonk.subscribers.get('stop@tribe.test').on[3], 'unsubscribed');
});

test('load honours an opt-out made in Twenty while addresses are verified (finding 3)', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST] });
  const people = ['a', 'moved', 'b'].map((n) => contact(`${n}@tribe.test`));
  const { receipt, suppressionRejects } = await load({
    people,
    listmonk,
    verdicts: { 'a@tribe.test': 'valid', 'moved@tribe.test': 'valid', 'b@tribe.test': 'valid' },
    onVerify: (email) => {
      if (email !== 'b@tribe.test') return;
      people[0].doNotContact = true;
      // The loader still holds the address this person had when it started.
      Object.assign(people[1], { outreachStatus: 'OPTED_OUT', emails: { primaryEmail: 'moved-new@tribe.test' } });
    },
  });
  assert.deepEqual([...listmonk.subscribers.keys()], ['b@tribe.test'], 'they never reach Listmonk at all');
  assert.deepEqual(suppressionRejects.map((r) => r.email), ['a@tribe.test', 'moved@tribe.test']);
  assert.equal(receipt.sendableRows, 1);
  assert.equal(receipt.readBack.ok, true);
});

test('load honours an opt-out made in Twenty while the import runs', async () => {
  const people = [contact('a@tribe.test'), contact('b@tribe.test')];
  const listmonk = createFakeListmonk({
    lists: [LIST],
    onRequest: (method, url) => {
      if (method === 'POST' && url.pathname === '/api/import/subscribers') people[0].doNotContact = true;
    },
  });
  const { receipt } = await load({ people, listmonk });
  assert.equal(listmonk.subscribers.get('a@tribe.test').on[3], 'unsubscribed');
  assert.deepEqual([receipt.readBack.ok, receipt.readBack.expected], [true, 1]);
});

test('an opt-out follows the person to a new address', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST] });
  const person = contact('new@tribe.test');
  listmonk.seed('old@tribe.test', { on: { 3: 'unsubscribed' }, attribs: { twenty_person_id: person.id } });
  const { receipt, optOuts } = await load({ people: [person], listmonk });
  assert.equal(listmonk.subscribers.has('new@tribe.test'), false);
  assert.deepEqual(optOuts.map((o) => o.email), ['new@tribe.test']);
  assert.equal(receipt.readBack.ok, true);
});

/** A person whose primary address is new@ and who still has old@ on their Twenty record. */
const movedPerson = () =>
  contact('new@tribe.test', {
    emails: { primaryEmail: 'new@tribe.test', additionalEmails: ['Old@Tribe.test'] },
  });
const OTHER_LIST = { id: 4, name: 'Konative — Newsletter' };

for (const [label, attribs] of [
  ['with no person id', {}],
  ['under a deleted (merged) record id', { twenty_person_id: 'merged-away' }],
]) {
  test(`an unsubscribe under a second address keeps the person off List 3, ${label}`, async () => {
    const listmonk = createFakeListmonk({ lists: [LIST, OTHER_LIST] });
    listmonk.seed('old@tribe.test', { on: { 4: 'unsubscribed' }, attribs });
    const { receipt, optOuts } = await load({ people: [movedPerson()], listmonk });
    assert.equal(listmonk.subscribers.has('new@tribe.test'), false);
    assert.equal(receipt.listmonkOptOutsExcluded, 1);
    assert.deepEqual(optOuts.map((o) => o.email), ['new@tribe.test']);
    assert.equal(receipt.readBack.ok, true);
  });
}

test('an unsubscribe under a second address takes an already loaded person off List 3', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST, OTHER_LIST] });
  const person = movedPerson();
  listmonk.seed('new@tribe.test', { on: ON_LIST, attribs: { twenty_person_id: person.id } });
  listmonk.seed('old@tribe.test', { on: { 4: 'unsubscribed' } });
  const { receipt } = await load({ people: [person], listmonk });
  assert.equal(listmonk.subscribers.get('new@tribe.test').on[3], 'unsubscribed');
  assert.equal(receipt.optOutsOnList.total, 1);
  assert.equal(receipt.readBack.ok, true);
});

test('a Twenty do-not-contact record sharing a second address keeps the person off List 3', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST] });
  const duplicate = contact('old@tribe.test', { doNotContact: true });
  const { receipt, suppressionRejects } = await load({
    people: [movedPerson()],
    otherPeople: [duplicate],
    listmonk,
  });
  assert.equal(listmonk.subscribers.has('new@tribe.test'), false);
  assert.deepEqual(suppressionRejects.map((r) => r.email), ['new@tribe.test']);
  assert.equal(receipt.readBack.ok, true);
});

test('load refuses a List 3 that is not the configured list, before it writes or pays', async () => {
  const listmonk = createFakeListmonk({ lists: [{ id: 3, name: 'Someone else' }] });
  listmonk.seed('stop@tribe.test', { on: ON_LIST });
  const { error, verified } = await load({
    people: [contact('stop@tribe.test', { doNotContact: true }), contact('a@tribe.test')],
    listmonk,
    verdicts: { 'a@tribe.test': 'valid' },
  });
  assert.match(error.message, /list 3 on this Listmonk is "Someone else"/);
  assert.deepEqual(verified, []);
  assert.deepEqual(listmonk.requests.filter((r) => !r.startsWith('GET')), []);
});

test('load --apply refuses the default host', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST] });
  const { error } = await load({
    people: [contact('a@tribe.test')],
    listmonk,
    env: { LISTMONK_URL: '', LISTMONK_USER: '', LISTMONK_PASSWORD: '' },
  });
  assert.match(error.message, /--apply has no default host/);
  assert.deepEqual(listmonk.requests, []);
});

test('one malformed address in Twenty is left out and counted, and is not verified', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST] });
  const { receipt, verified, report } = await load({
    people: [contact('broken@tribe'), contact('a@tribe.test')],
    listmonk,
    verdicts: { 'a@tribe.test': 'valid' },
  });
  assert.equal(receipt.malformedAddresses, 1);
  assert.equal(receipt.readBack.ok, true);
  assert.deepEqual(verified, ['a@tribe.test']);
  assert.deepEqual(report.map((r) => [r.email, r.tierReason]), [
    ['broken@tribe', 'invalid_format'],
    ['a@tribe.test', 'valid_named_titled'],
  ]);
});

test('a verification run that stops part-way does not pay twice', async () => {
  const outputDir = mkdtempSync(join(tmpdir(), 'kon56-segment-'));
  const log = join(outputDir, 'verification-results.jsonl');
  try {
    const people = ['a', 'b', 'c'].map((n) => contact(`${n}@tribe.test`));
    const verdicts = { 'a@tribe.test': 'valid', 'b@tribe.test': 'unknown', 'c@tribe.test': 'valid' };
    const listmonk = createFakeListmonk({ lists: [LIST] });
    const first = await load({
      people, listmonk, verdicts, outputDir,
      onVerify: (email) => {
        if (email === 'c@tribe.test') throw new Error('NeverBounce down');
      },
    });
    assert.match(first.error.message, /NeverBounce down/);
    assert.equal(statSync(log).mode & 0o777, 0o600);
    writeFileSync(log, `${readFileSync(log, 'utf8')}{"email":"c@tri`, 'utf8');

    const second = await load({ people, listmonk, verdicts, outputDir });
    assert.deepEqual(second.verified, ['b@tribe.test', 'c@tribe.test'], 'an unknown result is asked again');
    assert.deepEqual(second.receipt.verification, { checked: 2, reused: 1 });
    assert.equal(listmonk.subscribers.get('a@tribe.test').attribs.tier, 'A');

    const old = JSON.stringify({ email: 'a@tribe.test', result: 'valid', checkedAt: '2020-01-01T00:00:00Z' });
    writeFileSync(log, `${old}\n`);
    const third = await load({ people, listmonk, verdicts, outputDir });
    assert.equal(third.verified.length, 3, 'old results are checked again');
  } finally {
    rmSync(outputDir, { recursive: true, force: true });
  }
});

test('load --apply imports no Twenty-suppressed contact, whichever marker is set', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST] });
  const { receipt, suppressionRejects } = await load({
    people: [
      contact('dnc-flag@tribe.test', { doNotContact: true }),
      contact('unmailable@tribe.test', { mailable: false }),
      contact('opted-out@tribe.test', { outreachStatus: 'OPTED_OUT' }),
      contact('queued@tribe.test', { outreachStatus: 'QUEUED' }),
      contact('dnc-status@tribe.test', { outreachStatus: 'DNC' }),
      contact('bounced-status@tribe.test', { outreachStatus: 'BOUNCED' }),
      contact('ok@tribe.test'),
    ],
    listmonk,
  });
  assert.deepEqual([...listmonk.subscribers.keys()], ['ok@tribe.test']);
  assert.equal(suppressionRejects.length, 6);
  assert.equal(receipt.suppressionRejected, 6);
});

test('load without --apply imports nothing but still reports the opt-outs it would leave out', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST] });
  listmonk.seed('left@tribe.test', { on: { 3: 'unsubscribed' } });
  const { receipt } = await load({
    people: [contact('left@tribe.test'), contact('new@tribe.test')],
    listmonk,
    apply: false,
  });
  assert.equal(listmonk.imports.length, 0);
  assert.equal(receipt.listmonkOptOutsExcluded, 1);
  assert.equal(receipt.readBack, undefined);
});

test('load --run-neverbounce writes a report with the verdict and tier of every address', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST] });
  const { report } = await load({
    people: [contact('good@tribe.test'), contact('any@tribe.test'), contact('dead@tribe.test')],
    listmonk,
    verdicts: { 'good@tribe.test': 'valid', 'any@tribe.test': 'catchall', 'dead@tribe.test': 'invalid' },
  });
  assert.deepEqual(report.map((r) => [r.email, r.result, r.tier]), [
    ['good@tribe.test', 'valid', 'A'],
    ['any@tribe.test', 'catchall', 'B'],
    ['dead@tribe.test', 'invalid', 'C'],
  ]);
  assert.deepEqual([...listmonk.subscribers.keys()], ['good@tribe.test', 'any@tribe.test']);
});

test('compareReadBack counts an unconfirmed subscription as missing, not loaded', () => {
  const sub = (email, subscription_status, status = 'enabled') => ({
    email, status, lists: [{ id: 3, subscription_status }],
  });
  const result = compareReadBack({
    listId: 3,
    expectedEmails: ['a@x.test', 'b@x.test'],
    subscribers: [sub('a@x.test', 'confirmed'), sub('b@x.test', 'unconfirmed'), sub('c@x.test', 'unsubscribed')],
  });
  assert.deepEqual(result, { ok: false, activeCount: 2, missing: ['b@x.test'], unexpected: [] });
});

test('compareReadBack reports a mailable member even when they left another list', () => {
  const lists = [{ id: 3, subscription_status: 'confirmed' }, { id: 9, subscription_status: 'unsubscribed' }];
  const result = compareReadBack({
    listId: 3,
    expectedEmails: [],
    subscribers: [{ email: 'a@x.test', status: 'enabled', lists }],
  });
  assert.deepEqual(result.unexpected, ['a@x.test']);
});

test('private segment files may not be written inside any Git repository', () => {
  const base = mkdtempSync(join(tmpdir(), 'kon56-out-'));
  try {
    mkdirSync(join(base, 'other-repo', '.git'), { recursive: true });
    mkdirSync(join(base, 'other-repo', 'sub'));
    symlinkSync(join(base, 'other-repo', 'sub'), join(base, 'link'));
    const inside = [REPO_ROOT, join(REPO_ROOT, 'scripts'), join(REPO_ROOT, 'new/deep')];
    inside.push(join(base, 'other-repo'), join(base, 'other-repo/new/deep'), join(base, 'link/new'));
    for (const dir of inside) assert.throws(() => assertOutputOutsideRepo(dir), /inside a Git repository/, dir);
    assert.throws(() => assertOutputOutsideRepo('relative/dir'), /absolute path/);
    assert.equal(assertOutputOutsideRepo(join(base, 'new/deep')), join(base, 'new/deep'));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('the first load creates its private output folder', async () => {
  const base = mkdtempSync(join(tmpdir(), 'kon56-first-'));
  try {
    const outputDir = join(base, 'kon-56-out');
    const listmonk = createFakeListmonk({ lists: [LIST] });
    const { receipt } = await load({ people: [contact('a@tribe.test')], listmonk, outputDir });
    assert.equal(receipt.readBack.ok, true);
    assert.equal(statSync(outputDir).mode & 0o777, 0o700);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
