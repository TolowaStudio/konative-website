#!/usr/bin/env node
/**
 * KON-56: Twenty tribal BROADBAND segment → Listmonk List 3.
 *
 *   node scripts/konative-tribal-broadband-segment-loader.mjs check
 *   node scripts/konative-tribal-broadband-segment-loader.mjs export --output-dir /private/out
 *   node scripts/konative-tribal-broadband-segment-loader.mjs load --output-dir /private/out [--apply] [--run-neverbounce]
 */

import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { assignTiers, neverbounceVerifyEmails } from './konative-outreach-tier.mjs';
import {
  basicAuthHeader,
  fetchSubscribers,
  listSubscriptionStatus,
  optOutReason,
  runSync,
  validateRow,
} from './listmonk-segment-sync.mjs';
import { resolveListmonkEnv } from './listmonk-phase-env.mjs';
import { fetchSuppressedEmailSet, isSuppressedPerson } from './twenty-suppression.mjs';
import { DEFAULT_TWENTY_BASE_URL, resolveTwentyToken } from './twenty-phase-token.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_CONFIG_PATH = resolve(__dirname, '../config/konative-tribal-broadband-listmonk.json');

const norm = (v) => (v === null || v === undefined ? '' : String(v).trim());
const lower = (v) => norm(v).toLowerCase();

export function loadConfig(path = DEFAULT_CONFIG_PATH) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function personDisplayName(node) {
  const n = node?.name ?? {};
  return [norm(n.firstName), norm(n.lastName)].filter(Boolean).join(' ');
}

const PEOPLE_QUERY = `query KonativeTribalBroadbandPeople($after: String) {
  people(first: 100, after: $after, filter: { company: { tribalCategory: { eq: BROADBAND } } }) {
    totalCount
    pageInfo { hasNextPage endCursor }
    edges {
      node {
        id
        jobTitle
        position
        mailable
        doNotContact
        outreachStatus
        emails { primaryEmail }
        name { firstName lastName }
        company { id name }
      }
    }
  }
}`;

const COMPANIES_QUERY = `query KonativeTribalBroadbandCompanies($after: String) {
  companies(first: 100, after: $after, filter: { tribalCategory: { eq: BROADBAND } }) {
    totalCount
    pageInfo { hasNextPage endCursor }
    edges {
      node {
        id
        people { edges { node { id } } }
      }
    }
  }
}`;

export async function fetchGraphql(baseUrl, token, query, variables, fetchImpl = fetch) {
  const res = await fetchImpl(`${baseUrl}/graphql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`Twenty GraphQL HTTP ${res.status}`);
  const body = await res.json();
  if (body.errors?.length) throw new Error(`Twenty GraphQL errors: ${JSON.stringify(body.errors).slice(0, 500)}`);
  return body.data;
}

export async function fetchAllPeople(baseUrl, token, fetchImpl) {
  let after = null;
  const people = [];
  let totalCount = null;
  do {
    const data = await fetchGraphql(baseUrl, token, PEOPLE_QUERY, { after }, fetchImpl);
    if (totalCount == null) totalCount = data.people.totalCount;
    for (const edge of data.people.edges) people.push(edge.node);
    after = data.people.pageInfo.hasNextPage ? data.people.pageInfo.endCursor : null;
    if (after) await new Promise((r) => setTimeout(r, 700));
  } while (after);
  return { people, totalCount };
}

export async function fetchCompanyStats(baseUrl, token, fetchImpl) {
  let after = null;
  const companies = [];
  let totalCount = null;
  do {
    const data = await fetchGraphql(baseUrl, token, COMPANIES_QUERY, { after }, fetchImpl);
    if (totalCount == null) totalCount = data.companies.totalCount;
    for (const edge of data.companies.edges) companies.push(edge.node);
    after = data.companies.pageInfo.hasNextPage ? data.companies.pageInfo.endCursor : null;
    if (after) await new Promise((r) => setTimeout(r, 700));
  } while (after);
  const withPeople = companies.filter((c) => (c.people?.edges?.length ?? 0) > 0).length;
  return { totalCount, withPeople, withoutPeople: companies.length - withPeople };
}

export function summarizeSegment({ people, totalCount, companyStats }) {
  const withEmail = people.filter((p) => norm(p.emails?.primaryEmail));
  const companyIds = new Set(withEmail.map((p) => p.company?.id).filter(Boolean));
  return {
    companiesTotal: companyStats.totalCount,
    companiesWithPeople: companyStats.withPeople,
    companiesWithoutPeople: companyStats.withoutPeople,
    peopleTotal: totalCount,
    peopleFetched: people.length,
    peopleWithPrimaryEmail: withEmail.length,
    distinctCompaniesAmongPeople: companyIds.size,
  };
}

export function buildExportRows(people, companyIdsWithPeople) {
  const rows = [];
  for (const person of people) {
    const email = lower(person.emails?.primaryEmail);
    if (!email) continue;
    const companyId = person.company?.id;
    if (!companyId || !companyIdsWithPeople.has(companyId)) continue;
    rows.push({
      email,
      name: personDisplayName(person) || email,
      jobTitle: norm(person.jobTitle) || norm(person.position),
      companyId,
      companyName: norm(person.company?.name),
      twentyPersonId: person.id,
    });
  }
  return rows;
}

export function filterSuppressedRows(rows, suppressedSet) {
  const rejected = [];
  const kept = [];
  for (const row of rows) {
    if (suppressedSet.has(row.email)) rejected.push({ ...row, rejectReason: 'twenty_suppression' });
    else kept.push(row);
  }
  return { kept, rejected };
}

/**
 * Compare who can be mailed on the list with who the load meant to put there.
 * `missing`: loaded but not enabled + confirmed on the list. `unexpected`: mailable on the
 * list but not in this load (a stale row a campaign would still reach).
 */
export function compareReadBack({ expectedEmails, subscribers, listId }) {
  const expected = new Set(expectedEmails);
  const onList = subscribers.filter((s) => listSubscriptionStatus(s, listId) && !optOutReason(s, listId));
  const confirmed = new Set(
    onList.filter((s) => listSubscriptionStatus(s, listId) === 'confirmed').map((s) => s.email),
  );
  const missing = [...expected].filter((email) => !confirmed.has(email));
  const unexpected = onList.map((s) => s.email).filter((email) => !expected.has(email));
  return { ok: missing.length === 0 && unexpected.length === 0, activeCount: onList.length, missing, unexpected };
}

export function toListmonkManifest(tieredRows, listSlug) {
  return tieredRows
    .filter((r) => r.tier !== 'C')
    .map((r) =>
      validateRow(
        {
          email: r.email,
          name: r.name,
          listSlug,
          attribs: {
            tier: r.tier,
            tier_reason: r.tierReason,
            company_id: r.companyId,
            company_name: r.companyName,
            twenty_person_id: r.twentyPersonId,
            job_title: r.jobTitle,
          },
        },
        0,
      ),
    );
}

export function parseArgs(argv) {
  const cmd = argv[0];
  const args = {
    command: cmd,
    outputDir: null,
    apply: false,
    runNeverbounce: false,
    configPath: DEFAULT_CONFIG_PATH,
    tokenSecret: null,
    baseUrl: DEFAULT_TWENTY_BASE_URL,
  };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`Missing value for ${a}`);
      return argv[i];
    };
    if (a === '--output-dir') args.outputDir = next();
    else if (a === '--apply') args.apply = true;
    else if (a === '--run-neverbounce') args.runNeverbounce = true;
    else if (a === '--config') args.configPath = next();
    else if (a === '--token-secret') args.tokenSecret = next();
    else if (a === '--base-url') args.baseUrl = next();
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!['check', 'export', 'load'].includes(cmd)) {
    throw new Error('Usage: ... check | export --output-dir <dir> | load --output-dir <dir> [--apply] [--run-neverbounce]');
  }
  if ((cmd === 'export' || cmd === 'load') && !args.outputDir) {
    throw new Error('--output-dir is required for export/load');
  }
  return args;
}

function findRepoRoot(start) {
  let current = resolve(start);
  for (;;) {
    if (existsSync(resolve(current, '.git'))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function assertOutputOutsideRepo(outputDir, repoRoot) {
  if (!isAbsolute(outputDir)) throw new Error('--output-dir must be an absolute path outside the Git repository');
  const outReal = realpathSync(resolve(outputDir));
  const repoReal = realpathSync(repoRoot);
  const rel = relative(repoReal, outReal);
  if (rel === '' || !rel.startsWith('..')) throw new Error('refusing to write private segment artifacts inside Git repository');
  return outReal;
}

function writePrivateJson(dir, name, value) {
  const path = resolve(dir, name);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export async function runCheck(config, deps) {
  const token = resolveTwentyToken({ tokenSecret: deps.tokenSecret });
  const baseUrl = deps.baseUrl || DEFAULT_TWENTY_BASE_URL;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const { people, totalCount } = await fetchAllPeople(baseUrl, token, fetchImpl);
  const companyStats = await fetchCompanyStats(baseUrl, token, fetchImpl);
  const summary = summarizeSegment({ people, totalCount, companyStats });
  const expected = config.twenty;
  const drift = [];
  if (summary.companiesTotal !== expected.expectedCompanies) drift.push('companies');
  if (summary.companiesWithPeople !== expected.expectedCompaniesWithPeople) drift.push('companies_with_people');
  if (summary.peopleWithPrimaryEmail !== expected.expectedPeople) drift.push('people_with_email');
  return { summary, drift, ok: drift.length === 0 };
}

export async function runExportOrLoad(args, deps = {}) {
  const config = loadConfig(args.configPath);
  const token = resolveTwentyToken({ tokenSecret: args.tokenSecret ?? config.phaseSecrets?.twentyApiToken });
  const baseUrl = args.baseUrl || DEFAULT_TWENTY_BASE_URL;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const repoRoot = findRepoRoot(__dirname) ?? process.cwd();
  const outputDir = assertOutputOutsideRepo(args.outputDir, repoRoot);
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  chmodSync(outputDir, 0o700);

  const { people, totalCount } = await fetchAllPeople(baseUrl, token, fetchImpl);
  const companyStats = await fetchCompanyStats(baseUrl, token, fetchImpl);
  const summary = summarizeSegment({ people, totalCount, companyStats });
  writePrivateJson(outputDir, 'segment-summary.json', summary);

  const companyIdsWithPeople = new Set();
  let after = null;
  do {
    const data = await fetchGraphql(baseUrl, token, COMPANIES_QUERY, { after }, fetchImpl);
    for (const edge of data.companies.edges) {
      if ((edge.node.people?.edges?.length ?? 0) > 0) companyIdsWithPeople.add(edge.node.id);
    }
    after = data.companies.pageInfo.hasNextPage ? data.companies.pageInfo.endCursor : null;
    if (after) await new Promise((r) => setTimeout(r, 700));
  } while (after);

  let rows = buildExportRows(people, companyIdsWithPeople);
  const suppressed = await fetchSuppressedEmailSet({ baseUrl, token, fetchImpl });
  // The segment rows carry the same fields, so judge them here too: this also covers a
  // status (DNC, BOUNCED) that the Twenty filter cannot name.
  for (const person of people) {
    if (isSuppressedPerson(person)) suppressed.add(lower(person.emails?.primaryEmail));
  }
  const { kept, rejected } = filterSuppressedRows(rows, suppressed);
  rows = kept;

  if (args.runNeverbounce && args.command === 'load') {
    const apiKey = deps.neverbounceKey ?? (await readNeverbounceKey(deps));
    const verification = await neverbounceVerifyEmails(apiKey, rows.map((r) => r.email), fetchImpl);
    rows = rows.map((r) => {
      const v = verification.get(r.email);
      return v ? { ...r, verificationResult: v.result, verificationFlags: v.flags } : r;
    });
  }

  const tiered = assignTiers(rows);
  if (args.runNeverbounce && args.command === 'load') {
    writePrivateJson(
      outputDir,
      'verification-report.json',
      tiered.map((r) => ({
        email: r.email,
        result: r.verificationResult ?? null,
        flags: r.tierFlags,
        tier: r.tier,
        tierReason: r.tierReason,
      })),
    );
  }
  const tierCounts = { A: 0, B: 0, C: 0 };
  for (const r of tiered) tierCounts[r.tier] = (tierCounts[r.tier] ?? 0) + 1;
  writePrivateJson(outputDir, 'tier-summary.json', {
    tierCounts,
    suppressionRejected: rejected.length,
    exportCandidateCount: rows.length + rejected.length,
  });
  writePrivateJson(outputDir, 'suppression-rejects.json', rejected);
  writePrivateJson(outputDir, 'tiered-segment.json', tiered);

  const listSlug = config.listmonk.listSlug;
  const manifest = toListmonkManifest(tiered, listSlug);
  const manifestPath = resolve(outputDir, 'listmonk-manifest.json');
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  chmodSync(manifestPath, 0o600);

  const receipt = {
    command: args.command,
    summary,
    suppressionRejected: rejected.length,
    tierCounts,
    sendableRows: manifest.length,
    tierCExcluded: tiered.filter((r) => r.tier === 'C').length,
    manifestPath,
    listSlug,
    listId: config.listmonk.listId,
  };

  if (args.command === 'load') {
    const lm = resolveListmonkEnv(process.env, { spawn: deps.spawn });
    const { optedOut, ...sync } = await runSync({
      manifestPath,
      apply: args.apply,
      env: { LISTMONK_URL: lm.baseUrl, LISTMONK_USER: lm.user, LISTMONK_PASSWORD: lm.password },
      fetchImpl,
      listSlugFallbackId: config.listmonk.listId,
    });
    receipt.listmonk = sync;
    receipt.listmonkOptOutsExcluded = optedOut.length;
    writePrivateJson(outputDir, 'listmonk-opt-outs.json', optedOut);
    if (args.apply) {
      const { listId } = config.listmonk;
      const excluded = new Set(optedOut.map((o) => o.email));
      const expectedEmails = manifest.map((r) => r.email).filter((email) => !excluded.has(email));
      const subscribers = await fetchSubscribers({
        baseUrl: lm.baseUrl,
        authHeader: basicAuthHeader(lm.user, lm.password),
        listId,
        fetchImpl,
      });
      const result = compareReadBack({ expectedEmails, subscribers, listId });
      receipt.readBack = {
        listId,
        ok: result.ok,
        expected: expectedEmails.length,
        subscriber_count: result.activeCount,
        missing: result.missing.length,
        unexpected: result.unexpected.length,
      };
      writePrivateJson(outputDir, 'read-back-diff.json', {
        missing: result.missing,
        unexpected: result.unexpected,
      });
    }
  }

  writePrivateJson(outputDir, 'load-receipt.json', receipt);
  if (receipt.readBack && !receipt.readBack.ok) {
    const { listId, expected, subscriber_count: found, missing, unexpected } = receipt.readBack;
    throw new Error(
      `List ${listId} read-back does not match the load: expected ${expected}, found ${found} ` +
        `(${missing} missing, ${unexpected} unexpected). Addresses are in ${resolve(outputDir, 'read-back-diff.json')}`,
    );
  }
  return receipt;
}

async function readNeverbounceKey(deps) {
  const { spawnSync } = await import('node:child_process');
  const spawn = deps.spawn ?? spawnSync;
  const r = spawn(
    'motion-secret',
    ['run', 'neverbounce-api-key', 'NEVERBOUNCE_API_KEY', '--', 'node', '-e', 'process.stdout.write(process.env.NEVERBOUNCE_API_KEY||"")'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 45000 },
  );
  const key = norm(r?.stdout);
  if (r?.status !== 0 || !key) throw new Error('Could not read neverbounce-api-key from Phase');
  return key;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.command === 'check') {
      const config = loadConfig(args.configPath);
      const result = await runCheck(config, { tokenSecret: args.tokenSecret, baseUrl: args.baseUrl });
      console.log(JSON.stringify(result, null, 2));
      process.exitCode = result.ok ? 0 : 3;
    } else {
      const receipt = await runExportOrLoad(args);
      console.log(JSON.stringify(receipt, null, 2));
    }
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
