import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
import { resolveListId } from './listmonk-segment-sync.mjs';
import { resolveListmonkEnv } from './listmonk-phase-env.mjs';
import {
  assertOutputOutsideRepo,
  buildExportRows,
  compareReadBack,
  filterSuppressedRows,
  loadConfig,
  runCheck,
  runExportOrLoad,
  summarizeSegment,
  toListmonkManifest,
} from './konative-tribal-broadband-segment-loader.mjs';
import { createFakeListmonk, createFakeTwenty } from './konative-test-fakes.mjs';
import { fetchSuppressedEmailSet } from './twenty-suppression.mjs';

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
  const { kept, rejected } = filterSuppressedRows(rows, new Set(['b@x.test']));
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

test('resolveListId falls back to configured list id when slug missing', () => {
  const idx = new Map([['id:3', 3]]);
  assert.equal(resolveListId(idx, 'missing-slug', 3), 3);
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

test('fetchSuppressedEmailSet returns normalized email set from GraphQL pages', async () => {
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
  const set = await fetchSuppressedEmailSet({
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
  });
  const set = await fetchSuppressedEmailSet({ baseUrl: 'https://crm.test', token: 't', fetchImpl: twenty.fetchImpl });
  assert.deepEqual([...set].sort(), [
    'bounced@tribe.test',
    'do-not-contact@tribe.test',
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
  assert.equal(queryBody(script), queryBody(web));
});

test('fetchSuppressedEmailSet fails closed when Twenty rejects the query', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ errors: [{ message: 'bad enum' }] }) });
  await assert.rejects(
    fetchSuppressedEmailSet({ baseUrl: 'https://crm.test', token: 't', fetchImpl }),
    /suppression-source-error/,
  );
});

test('filterSuppressedRows rejects BOUNCED addresses from suppression set', () => {
  const rows = [{ email: 'bounced@tribe.gov' }, { email: 'ok@tribe.gov' }];
  const { kept, rejected } = filterSuppressedRows(rows, new Set(['bounced@tribe.gov']));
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

const LIST = { id: 3, slug: 'konative-tribal-broadband-twenty' };
const ON_LIST = { [LIST.id]: 'confirmed' };

/** Run `load` against the fakes. Returns the receipt or the error, plus the private files. */
async function load({ people, listmonk, apply = true, verdicts = null }) {
  const twenty = createFakeTwenty({
    segmentPeople: people,
    companies: people.map((p) => ({ id: p.company.id, people: { edges: [{ node: { id: p.id } }] } })),
  });
  const fetchImpl = async (url, init) => {
    const { hostname } = new URL(url);
    if (hostname === 'crm.test') return twenty.fetchImpl(url, init);
    if (hostname === 'listmonk.test') return listmonk.fetchImpl(url, init);
    if (hostname === 'api.neverbounce.com' && verdicts) {
      return { ok: true, json: async () => ({ status: 'success', result: verdicts[JSON.parse(init.body).email] }) };
    }
    throw new Error(`unexpected fetch ${hostname}`);
  };
  const env = {
    TWENTY_API_TOKEN: 'test-token',
    LISTMONK_URL: 'https://listmonk.test',
    LISTMONK_USER: 'u',
    LISTMONK_PASSWORD: 'p',
  };
  const prev = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  const outputDir = mkdtempSync(join(tmpdir(), 'kon56-segment-'));
  const file = (name) => JSON.parse(readFileSync(join(outputDir, name), 'utf8'));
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
      { fetchImpl, neverbounceKey: 'nb-key' },
    ).then((receipt) => ({ receipt }), (error) => ({ error }));
    return {
      ...outcome,
      savedReceipt: file('load-receipt.json'),
      diff: apply ? file('read-back-diff.json') : null,
      optOuts: file('listmonk-opt-outs.json'),
      suppressionRejects: file('suppression-rejects.json'),
      report: verdicts ? file('verification-report.json') : null,
    };
  } finally {
    rmSync(outputDir, { recursive: true, force: true });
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

test('load --apply never re-subscribes someone who opted out in Listmonk', async () => {
  const listmonk = createFakeListmonk({ lists: [LIST] });
  listmonk.seed('left@tribe.test', { on: { 3: 'unsubscribed' } });
  listmonk.seed('blocked@tribe.test', { status: 'blocklisted' });
  listmonk.seed('other-list@tribe.test', { on: { 9: 'unsubscribed' } });
  const { receipt, optOuts } = await load({
    people: ['left', 'blocked', 'other-list', 'new'].map((n) => contact(`${n}@tribe.test`)),
    listmonk,
  });
  assert.equal(listmonk.subscribers.get('left@tribe.test').on[3], 'unsubscribed');
  assert.deepEqual(listmonk.imports.flatMap((i) => i.emails), ['other-list@tribe.test', 'new@tribe.test']);
  assert.equal(receipt.listmonkOptOutsExcluded, 2);
  assert.deepEqual(optOuts.map((o) => [o.email, o.reason]), [
    ['left@tribe.test', 'unsubscribed'],
    ['blocked@tribe.test', 'subscriber_blocklisted'],
  ]);
  assert.equal(receipt.readBack.ok, true);
  assert.equal(receipt.readBack.expected, 2);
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

test('private segment files may not be written to the repo root or below it', () => {
  assert.throws(() => assertOutputOutsideRepo(REPO_ROOT, REPO_ROOT), /inside Git repository/);
  assert.throws(() => assertOutputOutsideRepo(join(REPO_ROOT, 'scripts'), REPO_ROOT), /inside Git repository/);
  assert.equal(assertOutputOutsideRepo(tmpdir(), REPO_ROOT), resolve(tmpdir()));
});
