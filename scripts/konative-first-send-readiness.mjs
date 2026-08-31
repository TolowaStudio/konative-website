#!/usr/bin/env node

/**
 * Machine-checkable first-send readiness reporter.
 *
 * Distinguishes the 7,650-person pool, 605 technically eligible contacts,
 * 164-person research cohort, and campaign-ready count. campaign_ready is
 * false unless every named gate is evidenced. This tool does not send.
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

export const POLICY_VERSION = 'konative-first-send-gates-v0.1.0';

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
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
    throw new Error(`Refusing to write private readiness reports inside Git repository: ${output}`);
  }
  return output;
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field.replace(/\r$/, ''));
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows;
  return body.map((values) => Object.fromEntries(header.map((key, index) => [key, values[index] ?? ''])));
}

export function loadPolicy(path) {
  const policy = JSON.parse(readFileSync(path, 'utf8'));
  if (policy.policy_version !== POLICY_VERSION) {
    throw new Error(`Unsupported policy version: ${policy.policy_version}`);
  }
  return policy;
}

function pipeList(value) {
  return String(value ?? '').split('|').map((item) => item.trim()).filter(Boolean);
}

function isRoleMailbox(email, prefixes) {
  const local = String(email ?? '').split('@')[0].toLowerCase();
  return prefixes.some((prefix) => local === prefix.replace(/@$/, '').toLowerCase());
}

export function evaluateRecord(row, policy, { queued = false } = {}) {
  const blockers = [];
  const personId = String(row.person_id ?? '').trim();
  const companyId = String(row.company_id ?? '').trim();
  if (!personId || !companyId) blockers.push('identity_unresolved');

  const auditBlockers = pipeList(row.campaign_readiness_blockers);
  blockers.push(...auditBlockers);

  if (queued || pipeList(row.exclusion_reasons).includes('unsafe_legacy_queue')) {
    blockers.push('unsafe_legacy_queue');
  }

  if (policy.known_relationship_holds.includes(personId)) {
    blockers.push('relationship_integrity_unverified');
  }

  if (isRoleMailbox(row.email, policy.role_mailbox_not_personal)) {
    blockers.push('role_mailbox_not_personal_address');
  }

  const global = policy.global_evidence;
  if (global.suppression.status !== 'pass') blockers.push('suppression_check_not_run');
  if (global.sender_reply_authentication.status !== 'pass') blockers.push('sender_reply_not_authenticated');
  if (global.cost.status !== 'pass') blockers.push('cost_receipt_missing');
  if (global.jurisdiction.status !== 'pass') blockers.push('jurisdiction_policy_not_run');
  if (global.copy_approval.status !== 'pass' || !global.copy_approval.approved_copy_ids?.includes(personId)) {
    blockers.push('copy_not_approved');
  }
  if (
    global.exact_recipient_approval.status !== 'pass'
    || !global.exact_recipient_approval.approved_person_ids?.includes(personId)
  ) {
    blockers.push('exact_recipient_not_approved');
  }
  if (String(row.outreach_status ?? '').toUpperCase() !== 'NOT_CONTACTED' && !row.prior_contact_cleared) {
    blockers.push('prior_contact_not_checked');
  } else if (global.suppression.status !== 'pass') {
    blockers.push('prior_contact_not_checked');
  }

  const unique = [...new Set(blockers)];
  return {
    person_id: personId,
    working_cohort_selected: row.working_cohort_selected === true || row.working_cohort_selected === 'true',
    queued,
    campaign_ready: unique.length === 0,
    exclusion_reasons: unique,
  };
}

export function buildReadinessReport({ policy, eligibleRows, queuedRows, generatedAt = new Date().toISOString() }) {
  const eligible = eligibleRows.map((row) => evaluateRecord(row, policy, { queued: false }));
  const queued = queuedRows.map((row) => evaluateRecord(row, policy, { queued: true }));
  const campaignReady = [...eligible, ...queued].filter((row) => row.campaign_ready);
  const cohort = eligible.filter((row) => row.working_cohort_selected);
  const reasonCounts = {};
  for (const row of [...eligible, ...queued]) {
    for (const reason of row.exclusion_reasons) {
      reasonCounts[reason] = (reasonCounts[reason] || 0) + 1;
    }
  }

  const universeOutside = policy.universe.people - eligible.length - queued.length;
  return {
    policy_version: POLICY_VERSION,
    generated_at: generatedAt,
    mode: 'NO_SEND',
    counts: {
      people_universe: policy.universe.people,
      technically_eligible: eligible.length,
      working_cohort: cohort.length,
      unsafe_queued: queued.length,
      campaign_ready: campaignReady.length,
      universe_outside_extracts: Math.max(0, universeOutside),
    },
    expected: policy.universe,
    gates: policy.gates.map((gate) => {
      const global = policy.global_evidence[gate.id];
      const recordLevel = ['identity', 'relationship_integrity'].includes(gate.id);
      return {
        id: gate.id,
        scope: recordLevel ? 'record' : 'global',
        evidenced: recordLevel
          ? [...eligible, ...queued].every((row) => !row.exclusion_reasons.includes(gate.blocker))
          : global?.status === 'pass',
        blocker: gate.blocker,
      };
    }),
    relationship_holds: {
      spec_count: policy.known_relationship_holds.length,
      in_eligible_or_queued_extract: [...eligible, ...queued].filter((row) => (
        policy.known_relationship_holds.includes(row.person_id)
      )).length,
      outside_extract: policy.known_relationship_holds.filter((id) => (
        ![...eligible, ...queued].some((row) => row.person_id === id)
      )).length,
    },
    reason_counts: reasonCounts,
    campaign_ready_person_ids: campaignReady.map((row) => row.person_id),
    exclusions: [...eligible, ...queued].map((row) => ({
      person_id: row.person_id,
      working_cohort_selected: row.working_cohort_selected,
      queued: row.queued,
      campaign_ready: row.campaign_ready,
      exclusion_reasons: row.exclusion_reasons,
    })),
    universe_bucket: {
      count: Math.max(0, universeOutside),
      reason: 'outside_eligible_and_queued_extracts',
      note: 'Per-person reasons for the remaining CRM universe require a full 7,650-person extract; they are not campaign-ready.',
    },
    hashes: {
      eligible_membership_sha256: sha256(JSON.stringify(eligible.map((row) => row.person_id).sort())),
      cohort_membership_sha256: sha256(JSON.stringify(cohort.map((row) => row.person_id).sort())),
      queued_membership_sha256: sha256(JSON.stringify(queued.map((row) => row.person_id).sort())),
    },
    rule: policy.rule,
  };
}

function parseArgs(argv) {
  const args = {
    policy: 'config/konative-first-send-gates-v0.1.0.json',
    candidates: null,
    queued: null,
    outputDir: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      index += 1;
      if (index >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[index];
    };
    if (arg === '--policy') args.policy = next();
    else if (arg === '--candidates') args.candidates = next();
    else if (arg === '--queued') args.queued = next();
    else if (arg === '--output-dir') args.outputDir = next();
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!args.candidates || !args.queued || !args.outputDir) {
    throw new Error('--candidates, --queued, and --output-dir are required');
  }
  return args;
}

export function main(argv = process.argv.slice(2), { cwd = process.cwd() } = {}) {
  const args = parseArgs(argv);
  const repoRoot = findRepoRoot(cwd) || cwd;
  const policy = loadPolicy(resolve(repoRoot, args.policy));
  const eligibleRows = parseCsv(readFileSync(resolve(args.candidates), 'utf8'));
  const queuedRows = parseCsv(readFileSync(resolve(args.queued), 'utf8'));
  const report = buildReadinessReport({ policy, eligibleRows, queuedRows });
  const outputDir = assertOutputOutsideRepo(args.outputDir, repoRoot);
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  chmodSync(outputDir, 0o700);
  writeFileSync(resolve(outputDir, 'first-send-readiness.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  chmodSync(resolve(outputDir, 'first-send-readiness.json'), 0o600);
  process.stdout.write(`${JSON.stringify({
    campaign_ready: report.counts.campaign_ready,
    technically_eligible: report.counts.technically_eligible,
    working_cohort: report.counts.working_cohort,
    unsafe_queued: report.counts.unsafe_queued,
    output_dir: outputDir,
  })}\n`);
  return report;
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error.stack || error.message || String(error)}\n`);
    process.exitCode = 1;
  }
}
