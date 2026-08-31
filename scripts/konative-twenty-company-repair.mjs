#!/usr/bin/env node

/**
 * Fail-closed Twenty company-relationship repair planner.
 *
 * This package plans four company creates, seven identity normalizations,
 * 27 reassignments, and merged-row quarantines from a frozen v2 spec.
 * It never mutates Twenty. --apply is refused until a separately named
 * human approval exists; even then this worker does not issue writes.
 */
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const RUNNER_VERSION = 'konative-twenty-company-repair-v0.1.0';
export const DEFAULT_SPEC = 'config/konative-company-repair-v2.json';

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function orgCandidateKey(legalName, rootDomain) {
  return `org_v1_${sha256(`konative|${legalName}|${rootDomain}`).slice(0, 24)}`;
}

export function relationshipHashCanonical(pairs) {
  const lines = pairs.map((row) => `${row.person_id}|${row.company_id}`).sort();
  return sha256(canonicalJson(lines));
}

export function relationshipHashManifest(pairs) {
  const lines = pairs.map((row) => `${row.person_id}|${row.company_id}`).sort();
  return sha256(`${lines.join('\n')}\n`);
}

export function membershipHash(ids) {
  const sorted = [...ids].sort();
  if (sorted.some((id) => !id) || new Set(sorted).size !== sorted.length) {
    throw new Error('Invalid person identity set');
  }
  return sha256(canonicalJson(sorted));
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

export function assertOutputOutsideRepo(outputDir, repoRoot) {
  const output = resolve(outputDir);
  const repo = resolve(repoRoot);
  const rel = relative(repo, output);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error(`Refusing to write private repair receipts inside Git repository: ${output}`);
  }
  return output;
}

function writePrivate(path, content) {
  writeFileSync(path, content, { encoding: 'utf8', mode: 0o600 });
  chmodSync(path, 0o600);
}

export function loadSpec(path) {
  const spec = JSON.parse(readFileSync(path, 'utf8'));
  if (spec.spec_version !== 'konative-company-repair-v2.0.0') {
    throw new Error(`Unsupported spec version: ${spec.spec_version}`);
  }
  return spec;
}

export function validateSpec(spec) {
  const mismatches = [];
  const orgs = new Map(spec.organizations.map((org) => [org.candidate_key, org]));

  for (const org of spec.organizations) {
    const computed = orgCandidateKey(org.legal_name, org.root_domain);
    if (computed !== org.candidate_key) {
      mismatches.push({
        kind: 'candidate_key',
        candidate_key: org.candidate_key,
        computed,
        legal_name: org.legal_name,
        root_domain: org.root_domain,
      });
    }
  }

  const creates = spec.organizations.filter((org) => org.resolution === 'create');
  const normalizations = spec.organizations.filter((org) => org.resolution === 'reuse');
  if (creates.length !== spec.expected.creates) {
    mismatches.push({ kind: 'create_count', expected: spec.expected.creates, actual: creates.length });
  }
  if (normalizations.length !== spec.expected.normalizations) {
    mismatches.push({
      kind: 'normalization_count',
      expected: spec.expected.normalizations,
      actual: normalizations.length,
    });
  }
  if (spec.reassignments.length !== spec.expected.reassignments) {
    mismatches.push({
      kind: 'reassignment_count',
      expected: spec.expected.reassignments,
      actual: spec.reassignments.length,
    });
  }
  if (spec.corrupt_companies.length !== spec.expected.corrupt_companies) {
    mismatches.push({
      kind: 'corrupt_company_count',
      expected: spec.expected.corrupt_companies,
      actual: spec.corrupt_companies.length,
    });
  }

  const personIds = spec.reassignments.map((row) => row.person_id);
  if (new Set(personIds).size !== personIds.length) {
    mismatches.push({ kind: 'duplicate_person_id' });
  }

  const bySource = new Map();
  for (const row of spec.reassignments) {
    if (!orgs.has(row.to_candidate_key)) {
      mismatches.push({ kind: 'unknown_target_org', person_id: row.person_id, to_candidate_key: row.to_candidate_key });
    }
    bySource.set(row.from_company_id, (bySource.get(row.from_company_id) || 0) + 1);
  }
  for (const company of spec.corrupt_companies) {
    const actual = bySource.get(company.id) || 0;
    if (actual !== company.live_relationship_count) {
      mismatches.push({
        kind: 'corrupt_relationship_count',
        company_id: company.id,
        expected: company.live_relationship_count,
        actual,
      });
    }
  }

  const unpublishedDuplicates = spec.quarantines.unresolved_zero_person_duplicates
    .filter((row) => !row.uuid);
  if (unpublishedDuplicates.length) {
    mismatches.push({
      kind: 'unpublished_duplicate_uuids',
      count: unpublishedDuplicates.length,
      descriptions: unpublishedDuplicates.map((row) => row.description),
    });
  }

  return { mismatches, creates, normalizations };
}

export function simulateRepair(spec) {
  const { mismatches, creates, normalizations } = validateSpec(spec);
  const orgByKey = new Map(spec.organizations.map((org) => [org.candidate_key, org]));

  const beforePairs = spec.reassignments.map((row) => ({
    person_id: row.person_id,
    company_id: row.from_company_id,
  }));
  const afterCandidatePairs = spec.reassignments.map((row) => ({
    person_id: row.person_id,
    company_id: row.to_candidate_key,
  }));
  const eligibleBefore = spec.reassignments.filter((row) => row.in_eligible_extract);
  const eligibleAfter = eligibleBefore.map((row) => ({
    person_id: row.person_id,
    company_id: row.to_candidate_key,
  }));

  const hashes = {
    live27_before_canonical: relationshipHashCanonical(beforePairs),
    live27_before_manifest: relationshipHashManifest(beforePairs),
    live27_after_candidate_canonical: relationshipHashCanonical(afterCandidatePairs),
    live27_after_candidate_manifest: relationshipHashManifest(afterCandidatePairs),
    eligible21_after_candidate_canonical: relationshipHashCanonical(eligibleAfter),
    eligible21_after_candidate_manifest: relationshipHashManifest(eligibleAfter),
  };

  const hashChecks = [
    ['live27_before_relationship_sha256', hashes.live27_before_canonical, hashes.live27_before_manifest],
    ['live27_proposed_candidate_key_sha256', hashes.live27_after_candidate_canonical, hashes.live27_after_candidate_manifest],
    ['resolved_eligible21_candidate_key_sha256', hashes.eligible21_after_candidate_canonical, hashes.eligible21_after_candidate_manifest],
  ];
  const hashMatches = {};
  for (const [name, canonical, manifest] of hashChecks) {
    const expected = spec.expected[name];
    const match = expected === canonical ? 'canonical' : expected === manifest ? 'manifest' : null;
    hashMatches[name] = {
      expected,
      canonical,
      manifest,
      match,
    };
    if (!match) {
      mismatches.push({
        kind: 'hash_mismatch',
        name,
        expected,
        canonical,
        manifest,
      });
    }
  }

  const plannedCreates = creates.map((org) => ({
    action: 'createCompany',
    candidate_key: org.candidate_key,
    payload: {
      name: org.legal_name,
      domainName: org.root_domain,
      orgType: org.org_type,
    },
    reason: org.normalization,
    status: 'planned_dry_run',
  }));

  const plannedNormalizations = normalizations.map((org) => ({
    action: 'updateCompanyIdentity',
    candidate_key: org.candidate_key,
    existing_uuid: org.existing_uuid,
    payload: {
      name: org.legal_name,
      domainName: org.root_domain,
    },
    reason: org.normalization,
    copy_unioned_enrichment: false,
    status: 'planned_dry_run',
  }));

  const plannedReassignments = spec.reassignments.map((row) => {
    const org = orgByKey.get(row.to_candidate_key);
    return {
      action: 'reassignPersonCompany',
      person_id: row.person_id,
      from_company_id: row.from_company_id,
      to_candidate_key: row.to_candidate_key,
      to_existing_uuid: org.existing_uuid,
      optimistic_precondition: { companyId: row.from_company_id },
      in_eligible_extract: row.in_eligible_extract,
      status: 'planned_dry_run',
    };
  });

  const plannedQuarantines = spec.quarantines.merged_companies.map((id) => ({
    action: 'quarantineCompany',
    company_id: id,
    delete: false,
    require_zero_relationships: true,
    status: 'planned_dry_run',
  }));

  const rollback = {
    written_before_first_reassignment: true,
    inverse_person_company: spec.reassignments.map((row) => ({
      person_id: row.person_id,
      restore_company_id: row.from_company_id,
    })),
    revert_normalizations: plannedNormalizations.map((row) => ({
      existing_uuid: row.existing_uuid,
      restore_from: 'pre_write_company_snapshot',
    })),
    created_company_disposition: 'retain_if_zero_relationships_then_quarantine_do_not_delete',
    merged_rows: 'unquarantine_do_not_delete',
  };

  const phases = [
    'assert_3878_company_lookup_and_27_relationships',
    'create_four_companies_capture_uuids',
    'normalize_seven_reused_identities',
    'reassign_27_with_optimistic_preconditions',
    'assert_merged_rows_zero_and_candidate_hash',
    'rerun_7650_person_campaign_audit',
    'quarantine_five_merged_rows',
    'stop_no_send_no_campaign_state',
  ];

  return {
    runner_version: RUNNER_VERSION,
    mode: 'NO_WRITE',
    writes_performed: [],
    phases,
    counts: {
      creates: plannedCreates.length,
      normalizations: plannedNormalizations.length,
      reassignments: plannedReassignments.length,
      quarantines: plannedQuarantines.length,
      eligible_reassignments: eligibleBefore.length,
      extra_universe_reassignments: spec.reassignments.length - eligibleBefore.length,
    },
    creates: plannedCreates,
    normalizations: plannedNormalizations,
    reassignments: plannedReassignments,
    quarantines: plannedQuarantines,
    unresolved_quarantines: spec.quarantines.unresolved_zero_person_duplicates,
    hashes,
    hash_matches: hashMatches,
    rollback,
    mismatches,
    campaign_state_unchanged: true,
    fail_closed: mismatches.filter((row) => row.kind !== 'unpublished_duplicate_uuids').length === 0,
  };
}

export function buildReceipt(spec, simulation, generatedAt = new Date().toISOString()) {
  const blocking = simulation.mismatches.filter((row) => row.kind !== 'unpublished_duplicate_uuids');
  return {
    receipt_version: RUNNER_VERSION,
    generated_at: generatedAt,
    observed_date: spec.observed_date,
    mode: 'NO_WRITE',
    result: blocking.length ? 'dry_run_mismatch_no_write' : 'dry_run_ready_no_write',
    writes_performed: [],
    twenty_mutations: 0,
    sends: 0,
    creates: simulation.creates,
    normalizations: simulation.normalizations,
    reassignments: simulation.reassignments.map((row) => ({
      person_id: row.person_id,
      from_company_id: row.from_company_id,
      to_candidate_key: row.to_candidate_key,
      to_existing_uuid: row.to_existing_uuid,
      in_eligible_extract: row.in_eligible_extract,
    })),
    quarantines: simulation.quarantines,
    unresolved_quarantines: simulation.unresolved_quarantines,
    hashes: simulation.hash_matches,
    rollback: simulation.rollback,
    mismatches: simulation.mismatches,
    expected: spec.expected,
    distinctions: {
      relationship_repair: true,
      commercial_classification: false,
      cohort_membership: false,
      campaign_authority: false,
    },
    approval_required: [
      'four company creates with exact reviewed payloads',
      'seven existing-company identity normalizations',
      'all 27 person-to-company reassignments',
      'five merged-company quarantines',
      'zero-person duplicate quarantines only after UUIDs are evidenced',
      'no-send/no-campaign-state boundary',
      'rollback receipt and post-write full-audit gates',
    ],
  };
}

export function refuseApply(flag) {
  if (!flag) return;
  throw new Error(
    'CRM writes are not authorized. This runner is dry-run only. The command that would have run is a Twenty create/update/reassign/quarantine transaction; it was not executed.',
  );
}

function parseArgs(argv) {
  const args = { apply: false, spec: null, outputDir: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      index += 1;
      if (index >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[index];
    };
    if (arg === '--spec') args.spec = next();
    else if (arg === '--output-dir') args.outputDir = next();
    else if (arg === '--apply') args.apply = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!args.outputDir) throw new Error('--output-dir is required');
  return args;
}

export function main(argv = process.argv.slice(2), { cwd = process.cwd() } = {}) {
  const args = parseArgs(argv);
  refuseApply(args.apply);
  const repoRoot = findRepoRoot(cwd) || cwd;
  const specPath = resolve(repoRoot, args.spec || DEFAULT_SPEC);
  const spec = loadSpec(specPath);
  const simulation = simulateRepair(spec);
  const receipt = buildReceipt(spec, simulation);
  const outputDir = assertOutputOutsideRepo(args.outputDir, repoRoot);
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  chmodSync(outputDir, 0o700);
  writePrivate(resolve(outputDir, 'company-repair-dry-run-receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`);
  writePrivate(resolve(outputDir, 'company-repair-rollback.json'), `${JSON.stringify(simulation.rollback, null, 2)}\n`);
  const summary = {
    mode: receipt.mode,
    result: receipt.result,
    creates: receipt.creates.length,
    normalizations: receipt.normalizations.length,
    reassignments: receipt.reassignments.length,
    quarantines: receipt.quarantines.length,
    mismatches: receipt.mismatches.length,
    writes_performed: receipt.writes_performed,
    output_dir: outputDir,
    blocking_hash_or_key_mismatch: simulation.mismatches.some(
      (row) => row.kind === 'hash_mismatch' || row.kind === 'candidate_key',
    ),
  };
  process.stdout.write(`${JSON.stringify(summary)}\n`);
  return { receipt, summary };
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  try {
    const { summary } = main();
    if (summary.blocking_hash_or_key_mismatch) process.exitCode = 2;
  } catch (error) {
    process.stderr.write(`${error.stack || error.message || String(error)}\n`);
    process.exitCode = 1;
  }
}
