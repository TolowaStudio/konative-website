#!/usr/bin/env node
/**
 * KON-56: Twenty tribal BROADBAND segment → Listmonk List 3.
 *
 *   node scripts/konative-tribal-broadband-segment-loader.mjs check
 *   node scripts/konative-tribal-broadband-segment-loader.mjs export --output-dir /private/out
 *   node scripts/konative-tribal-broadband-segment-loader.mjs load --output-dir /private/out [--apply] [--run-neverbounce]
 *
 * A load reads opt-outs from Twenty and Listmonk before it writes and again after, and takes
 * anyone who opted out off List 3. What an opt-out covers: konative-opt-out-rule.mjs.
 */

import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { assignTiers, neverbounceVerifyEmails, verificationEntry } from './konative-outreach-tier.mjs';
import {
  basicAuthHeader,
  fetchSubscribers,
  isEmailAddress,
  isMailableOnList,
  listSubscriptionStatus,
  readLists,
  resolveConfiguredList,
  runSync,
  unsubscribeOptOuts,
  validateRow,
} from './listmonk-segment-sync.mjs';
import { resolveListmonkEnv } from './listmonk-phase-env.mjs';
import { addressesOf, fetchSuppression, isSuppressedPerson } from './twenty-suppression.mjs';
import { createAddressBook } from './konative-opt-out-rule.mjs';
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
        emails { primaryEmail additionalEmails }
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

/** Read every page of one connection. Throws if Twenty counts more rows than it returned. */
async function fetchAllNodes(baseUrl, token, query, field, fetchImpl) {
  let after = null;
  const nodes = [];
  let totalCount = null;
  do {
    const connection = (await fetchGraphql(baseUrl, token, query, { after }, fetchImpl))[field];
    totalCount = connection.totalCount;
    for (const edge of connection.edges) nodes.push(edge.node);
    after = connection.pageInfo.hasNextPage ? connection.pageInfo.endCursor : null;
    if (after) await new Promise((r) => setTimeout(r, 700));
  } while (after);
  if (!(nodes.length >= totalCount)) {
    throw new Error(`Twenty returned ${nodes.length} of ${totalCount} ${field}; run again`);
  }
  return { nodes, totalCount };
}

export async function fetchAllPeople(baseUrl, token, fetchImpl) {
  const { nodes, totalCount } = await fetchAllNodes(baseUrl, token, PEOPLE_QUERY, 'people', fetchImpl);
  return { people: nodes, totalCount };
}

export async function fetchCompanyStats(baseUrl, token, fetchImpl) {
  const { nodes, totalCount } = await fetchAllNodes(baseUrl, token, COMPANIES_QUERY, 'companies', fetchImpl);
  const idsWithPeople = new Set(nodes.filter((c) => (c.people?.edges?.length ?? 0) > 0).map((c) => c.id));
  const withPeople = idsWithPeople.size;
  return { totalCount, withPeople, withoutPeople: nodes.length - withPeople, idsWithPeople };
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
      addresses: addressesOf(person.emails),
      name: personDisplayName(person) || email,
      jobTitle: norm(person.jobTitle) || norm(person.position),
      companyId,
      companyName: norm(person.company?.name),
      twentyPersonId: person.id,
    });
  }
  return rows;
}

/** @param {{ emails: Set<string>, personIds: Set<string> }} suppression */
export function filterSuppressedRows(rows, suppression) {
  const rejected = [];
  const kept = [];
  for (const row of rows) {
    const addresses = [row.email, ...(row.addresses ?? [])];
    if (addresses.some((a) => suppression.emails.has(a)) || suppression.personIds.has(row.twentyPersonId)) {
      rejected.push({ ...row, rejectReason: 'twenty_suppression' });
    } else kept.push(row);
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
  const onList = subscribers.filter((s) => isMailableOnList(s, listId));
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
    .map((r, i) =>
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
        i,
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

/** Refuse any folder inside a Git repository, this one or another. It may not exist yet. */
export function assertOutputOutsideRepo(outputDir) {
  if (!isAbsolute(outputDir)) throw new Error('--output-dir must be an absolute path outside any Git repository');
  const target = resolve(outputDir);
  let existing = target;
  while (!existsSync(existing)) existing = dirname(existing);
  const real = join(realpathSync(existing), relative(existing, target));
  if (findRepoRoot(real)) throw new Error('refusing to write private segment artifacts inside a Git repository');
  return real;
}

function writePrivateJson(dir, name, value) {
  const path = resolve(dir, name);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** Append one JSON line. The leading newline closes a line that a crash may have cut off. */
function appendPrivateLine(path, value) {
  appendFileSync(path, `\n${JSON.stringify(value)}\n`, { mode: 0o600 });
}

const VERIFICATION_LOG = 'verification-results.jsonl';
const VERIFICATION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Definite results paid for in the last week. A line cut off by a crash is skipped. */
function readVerificationLog(path, now) {
  const known = new Map();
  if (!existsSync(path)) return known;
  for (const line of readFileSync(path, 'utf8').split('\n').filter(Boolean)) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const fresh = now - Date.parse(entry.checkedAt) < VERIFICATION_MAX_AGE_MS;
    if (fresh && entry.result !== 'unknown') known.set(entry.email, verificationEntry(entry.result));
  }
  return known;
}

/**
 * Verify each address once. Every result is saved as it arrives, so a run that stops
 * part-way does not pay again for the addresses it finished.
 */
async function verifyRows(rows, { apiKey, outputDir, fetchImpl, pauseMs }) {
  const logPath = resolve(outputDir, VERIFICATION_LOG);
  const known = readVerificationLog(logPath, Date.now());
  const emails = [...new Set(rows.map((r) => r.email))].filter(isEmailAddress);
  const save = (email, result) => appendPrivateLine(logPath, { email, result, checkedAt: new Date().toISOString() });
  const checked = await neverbounceVerifyEmails(
    apiKey,
    emails.filter((email) => !known.has(email)),
    fetchImpl,
    { onResult: save, pauseMs },
  );
  return {
    checked: checked.size,
    reused: emails.length - checked.size,
    rows: rows.map((r) => {
      const v = checked.get(r.email) ?? known.get(r.email);
      return v ? { ...r, verificationResult: v.result, verificationFlags: v.flags } : r;
    }),
  };
}

const countBy = (items, key) =>
  items.reduce((counts, item) => ({ ...counts, [item[key]]: (counts[item[key]] ?? 0) + 1 }), {});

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
  const outputDir = assertOutputOutsideRepo(args.outputDir);
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  chmodSync(outputDir, 0o700);

  // Settle where this load goes before reading contacts or paying NeverBounce.
  const target = args.command === 'load' ? await openTargetList(config, args, deps, fetchImpl) : null;

  const { people, totalCount } = await fetchAllPeople(baseUrl, token, fetchImpl);
  const companyStats = await fetchCompanyStats(baseUrl, token, fetchImpl);
  const summary = summarizeSegment({ people, totalCount, companyStats });
  writePrivateJson(outputDir, 'segment-summary.json', summary);

  const allRows = buildExportRows(people, companyStats.idsWithPeople);
  const addressesFor = createAddressBook(people.map((p) => ({ personId: p.id, emails: addressesOf(p.emails) })));
  const readSuppression = async () => {
    const suppression = await fetchSuppression({ baseUrl, token, fetchImpl });
    // The segment rows carry the same fields, so judge them here too: this also covers a
    // status (DNC, BOUNCED) that the Twenty filter cannot name.
    for (const person of people.filter(isSuppressedPerson)) {
      for (const email of addressesOf(person.emails)) suppression.emails.add(email);
      suppression.personIds.add(person.id);
    }
    return suppression;
  };
  let suppression = await readSuppression();
  let { kept: rows, rejected } = filterSuppressedRows(allRows, suppression);

  const verify = args.runNeverbounce && args.command === 'load';
  let verification = null;
  if (verify) {
    const apiKey = deps.neverbounceKey ?? (await readNeverbounceKey(deps));
    verification = await verifyRows(rows, { apiKey, outputDir, fetchImpl, pauseMs: deps.verifyPauseMs });
    // Checking hundreds of addresses takes minutes. Read again who opted out meanwhile.
    suppression = await readSuppression();
    const again = filterSuppressedRows(verification.rows, suppression);
    rows = again.kept;
    rejected = [...rejected, ...again.rejected];
  }

  const tiered = assignTiers(rows);
  if (verify) {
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
    malformedAddresses: tiered.filter((r) => r.tierReason === 'invalid_format').length,
    manifestPath,
    listSlug,
    listId: config.listmonk.listId,
  };
  if (verification) receipt.verification = { checked: verification.checked, reused: verification.reused };

  if (target) {
    const { listId, connection } = target;
    receipt.listmonkHost = target.host;

    // Before the import, so a load that fails part-way still leaves no known opt-out on the
    // list. After it, to catch whoever opted out while it ran.
    const removed = [];
    const removeOptOuts = async () => {
      const found = await unsubscribeOptOuts({ ...connection, listId, suppression, addressesFor, apply: args.apply });
      removed.push(...found);
      // Kept across runs: Listmonk does not record who was unsubscribed by a load.
      const at = new Date().toISOString();
      for (const entry of found) {
        appendPrivateLine(resolve(outputDir, 'listmonk-unsubscribed.jsonl'), { ...entry, listId, applied: args.apply, at });
      }
    };
    await removeOptOuts();

    const { optedOut, ...sync } = await runSync({
      manifestPath,
      apply: args.apply,
      env: target.env,
      fetchImpl,
      listIds: new Map([[listSlug, listId]]),
      addressesFor,
    });
    receipt.listmonk = sync;
    receipt.listmonkOptOutsExcluded = optedOut.length;
    writePrivateJson(outputDir, 'listmonk-opt-outs.json', optedOut);

    if (args.apply) {
      suppression = await readSuppression();
      await removeOptOuts();
      const excluded = new Set([...optedOut, ...removed].map((o) => o.email));
      const expectedEmails = manifest.map((r) => r.email).filter((email) => !excluded.has(email));
      const subscribers = await fetchSubscribers({ ...connection, listId });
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
    // With --apply these were unsubscribed from the list; without it, they would be.
    receipt.optOutsOnList = { total: removed.length, byReason: countBy(removed, 'reason') };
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

/** The Listmonk this load writes to, with its list checked by name. */
async function openTargetList(config, args, deps, fetchImpl) {
  const lm = resolveListmonkEnv(process.env, { spawn: deps.spawn, requireExplicit: args.apply });
  const connection = { baseUrl: lm.baseUrl, authHeader: basicAuthHeader(lm.user, lm.password), fetchImpl };
  return {
    connection,
    host: new URL(lm.baseUrl).host,
    env: { LISTMONK_URL: lm.baseUrl, LISTMONK_USER: lm.user, LISTMONK_PASSWORD: lm.password },
    listId: resolveConfiguredList(await readLists(connection), config.listmonk),
  };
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
