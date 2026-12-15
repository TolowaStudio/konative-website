import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  applyDuplicateAndCompanyCaps,
  assignTiers,
  classifyOutreachTier,
  neverbounceVerifyEmails,
} from './konative-outreach-tier.mjs';
import { resolveListId } from './listmonk-segment-sync.mjs';
import { resolveListmonkEnv } from './listmonk-phase-env.mjs';
import {
  buildExportRows,
  filterSuppressedRows,
  loadConfig,
  runCheck,
  runExportOrLoad,
  summarizeSegment,
  toListmonkManifest,
} from './konative-tribal-broadband-segment-loader.mjs';
import {
  fetchSuppressedEmailSet,
  TWENTY_SUPPRESSION_STATUS_FILTER,
} from './twenty-suppression.mjs';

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

test('neverbounceVerifyEmails returns per-address results', async () => {
  const calls = [];
  const map = await neverbounceVerifyEmails(
    'test-key',
    ['a@x.test', 'b@x.test'],
    async (url) => {
      calls.push(url);
      const email = new URL(url).searchParams.get('email');
      return {
        ok: true,
        json: async () => ({
          status: 'success',
          result: email === 'a@x.test' ? 'valid' : 'catchall',
        }),
      };
    },
  );
  assert.equal(calls.length, 2);
  assert.equal(map.get('a@x.test')?.result, 'valid');
  assert.equal(map.get('b@x.test')?.result, 'catchall');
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

test('fetchSuppressedEmailSet includes BOUNCED and DNC outreachStatus', async () => {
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
                    doNotContact: false,
                    mailable: true,
                    outreachStatus: 'BOUNCED',
                    emails: { primaryEmail: 'bounced@tribe.gov' },
                  },
                },
                {
                  node: {
                    doNotContact: false,
                    mailable: true,
                    outreachStatus: 'DNC',
                    emails: { primaryEmail: 'dnc@tribe.gov' },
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
  assert.equal(set.has('bounced@tribe.gov'), true);
  assert.equal(set.has('dnc@tribe.gov'), true);
});

test('filterSuppressedRows rejects BOUNCED addresses from suppression set', () => {
  const rows = [{ email: 'bounced@tribe.gov' }, { email: 'ok@tribe.gov' }];
  const { kept, rejected } = filterSuppressedRows(rows, new Set(['bounced@tribe.gov']));
  assert.equal(kept.length, 1);
  assert.equal(kept[0].email, 'ok@tribe.gov');
  assert.equal(rejected[0].rejectReason, 'twenty_suppression');
});

test('suppressedPeopleQuery requests DNC and BOUNCED statuses', () => {
  assert.ok(TWENTY_SUPPRESSION_STATUS_FILTER.includes('BOUNCED'));
  assert.ok(TWENTY_SUPPRESSION_STATUS_FILTER.includes('DNC'));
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

function mockTwentyListmonkFetch({ peopleNodes, companyNodes, listmonkTotal = 2 }) {
  return async (url, init) => {
    const u = String(url);
    if (u.includes('/graphql')) {
      const body = JSON.parse(init.body);
      const q = body.query;
      if (q.includes('KonativeTribalBroadbandPeople')) {
        return {
          ok: true,
          json: async () => ({
            data: {
              people: {
                totalCount: peopleNodes.length,
                pageInfo: { hasNextPage: false },
                edges: peopleNodes.map((node) => ({ node })),
              },
            },
          }),
        };
      }
      if (q.includes('KonativeTribalBroadbandCompanies')) {
        return {
          ok: true,
          json: async () => ({
            data: {
              companies: {
                totalCount: companyNodes.length,
                pageInfo: { hasNextPage: false },
                edges: companyNodes.map((node) => ({ node })),
              },
            },
          }),
        };
      }
      if (q.includes('doNotContact')) {
        return {
          ok: true,
          json: async () => ({
            data: { people: { pageInfo: { hasNextPage: false }, edges: [] } },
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
    }
    if (u.includes('api.neverbounce.com')) {
      return { ok: true, json: async () => ({ status: 'success', result: 'valid' }) };
    }
    if (u.includes('/api/lists?')) {
      return {
        ok: true,
        json: async () => ({
          data: { results: [{ id: 3, slug: 'konative-tribal-broadband-twenty' }] },
        }),
      };
    }
    if (u.includes('/api/import/subscribers') && init?.method === 'GET') {
      return { ok: true, json: async () => ({ data: { status: 'none' } }) };
    }
    if (u.includes('/api/import/subscribers') && init?.method === 'POST') {
      let overwrite = false;
      if (init.body instanceof FormData) {
        const params = init.body.get('params');
        overwrite = JSON.parse(String(params)).overwrite;
      }
      return {
        ok: true,
        json: async () => ({ data: { status: 'finished', overwrite } }),
      };
    }
    if (u.includes('/api/subscribers?')) {
      return { ok: true, json: async () => ({ data: { total: listmonkTotal } }) };
    }
    if (/\/api\/lists\/\d+$/.test(u)) {
      return { ok: true, json: async () => ({ data: { name: 'List 3', subscriber_count: listmonkTotal } }) };
    }
    throw new Error(`unexpected fetch ${u} ${init?.method ?? ''}`);
  };
}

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
      fetchImpl: mockTwentyListmonkFetch({ peopleNodes: people, companyNodes: companies }),
    });
    assert.equal(result.ok, true);
    assert.equal(result.drift.length, 0);
  } finally {
    if (prev === undefined) delete process.env.TWENTY_API_TOKEN;
    else process.env.TWENTY_API_TOKEN = prev;
  }
});

test('runExportOrLoad load apply writes verification report and listmonk read-back', async () => {
  const outputDir = mkdtempSync(join(tmpdir(), 'kon56-segment-'));
  const prev = {
    TWENTY_API_TOKEN: process.env.TWENTY_API_TOKEN,
    LISTMONK_URL: process.env.LISTMONK_URL,
    LISTMONK_USER: process.env.LISTMONK_USER,
    LISTMONK_PASSWORD: process.env.LISTMONK_PASSWORD,
  };
  process.env.TWENTY_API_TOKEN = 'test-token';
  process.env.LISTMONK_URL = 'https://listmonk.test';
  process.env.LISTMONK_USER = 'u';
  process.env.LISTMONK_PASSWORD = 'p';

  const people = [
    {
      id: 'p1',
      emails: { primaryEmail: 'director@tribe.gov' },
      company: { id: 'co1', name: 'Nation' },
      name: { firstName: 'Dee', lastName: 'Rector' },
      jobTitle: 'Director',
    },
  ];
  const companies = [{ id: 'co1', people: { edges: [{ node: { id: 'p1' } }] } }];
  let importOverwrite;
  const fetchImpl = async (url, init) => {
    const inner = mockTwentyListmonkFetch({ peopleNodes: people, companyNodes: companies, listmonkTotal: 1 });
    const res = await inner(url, init);
    if (String(url).includes('/api/import/subscribers') && init?.method === 'POST' && init.body instanceof FormData) {
      importOverwrite = JSON.parse(String(init.body.get('params'))).overwrite;
    }
    return res;
  };

  try {
    const receipt = await runExportOrLoad(
      {
        command: 'load',
        outputDir,
        apply: true,
        runNeverbounce: true,
        configPath: join(process.cwd(), 'config/konative-tribal-broadband-listmonk.json'),
        baseUrl: 'https://crm.test',
        tokenSecret: null,
      },
      { fetchImpl, neverbounceKey: 'nb-key' },
    );
    assert.equal(receipt.sendableRows, 1);
    assert.equal(receipt.readBack?.subscriber_count, 1);
    assert.equal(importOverwrite, true);
    const verification = JSON.parse(readFileSync(join(outputDir, 'verification-report.json'), 'utf8'));
    assert.equal(verification['director@tribe.gov'].result, 'valid');
    const manifest = JSON.parse(readFileSync(join(outputDir, 'listmonk-manifest.json'), 'utf8'));
    assert.equal(manifest[0].attribs.tier, 'A');
  } finally {
    rmSync(outputDir, { recursive: true, force: true });
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});