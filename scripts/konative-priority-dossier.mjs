#!/usr/bin/env node

/**
 * Deterministic first-25 selection and validation for the Konative
 * first-contact research dossier. Does not scrape, send, or write CRM.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DOSSIER_VERSION = 'konative-first-contact-research-dossier-2026-08-31';
export const PROSPECTS_VERSION = 'konative-tribal-broadband-prospects-v0.1.0';
export const NTIA_VERSION = 'konative-ntia-tbcp-awardees-observed-2026-08-31';
export const TARGET_COUNT = 25;

export const KIND_SCORE = Object.freeze({
  utility_telecom: 100,
  consortium: 80,
  economic_development_or_enterprise: 60,
  state_native_entity: 40,
  education_affiliate: 20,
  tribe_or_tribal_government: 10,
});

export const INFRA_NAME_RE = /telecom|telephone|communications|networks|utility|power|broadband|connect/i;
export const ROUND_SCORE_PER_LISTED_ROUND = 5;
export const INFRA_NAME_BONUS = 8;

const ROLE_LOCAL_PARTS = [
  'info',
  'admin',
  'administration',
  'contact',
  'office',
  'itinfo',
  'techsupport',
  'fiber.questions',
  'touawebsiteinfo',
  'websiteinfo',
  'support',
];

function looksPersonalEmail(value) {
  if (!value) return false;
  const local = String(value).split('@')[0].toLowerCase();
  if (ROLE_LOCAL_PARTS.includes(local)) return false;
  if (local.includes('info') || local.includes('support') || local.includes('admin') || local.includes('office')) {
    return false;
  }
  return !local.includes('.');
}

export function loadJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function scoreQueueRow(row, index, { ntiaByKey }) {
  const ntiaRow = ntiaByKey.get(row.id) || null;
  const kindScore = KIND_SCORE[row.organization_kind] ?? 0;
  const ntiaRounds = Array.isArray(ntiaRow?.ntia_rounds) ? ntiaRow.ntia_rounds : [];
  const roundCount = ntiaRounds.length;
  const roundScore = roundCount * ROUND_SCORE_PER_LISTED_ROUND;
  const nameInfraBonus = INFRA_NAME_RE.test(row.organization) ? INFRA_NAME_BONUS : 0;
  const total = kindScore + roundScore + nameInfraBonus;
  return {
    id: row.id,
    organization: row.organization,
    organization_kind: row.organization_kind,
    source_url: row.source_url,
    queue_index: index,
    kind_score: kindScore,
    round_count: roundCount,
    round_score: roundScore,
    name_infra_bonus: nameInfraBonus,
    ntia_rounds: ntiaRounds,
    ntia_listing: ntiaRow?.ntia_listing || null,
    total,
  };
}

export function compareScoredRows(a, b) {
  if (b.total !== a.total) return b.total - a.total;
  if (a.queue_index !== b.queue_index) return a.queue_index - b.queue_index;
  return a.id.localeCompare(b.id);
}

export function selectPriorityOrganizations(prospects, ntia, { limit = TARGET_COUNT } = {}) {
  const ntiaByKey = new Map((ntia.organizations || []).map((row) => [row.key, row]));
  const scored = (prospects.remaining_contact_queue || []).map((row, index) => (
    scoreQueueRow(row, index, { ntiaByKey })
  ));
  const ranked = scored.slice().sort(compareScoredRows);
  return {
    scoring_inputs: {
      kind_score: KIND_SCORE,
      round_score_per_listed_round: ROUND_SCORE_PER_LISTED_ROUND,
      infra_name_bonus: INFRA_NAME_BONUS,
      infra_name_pattern: String(INFRA_NAME_RE),
      universe: 'remaining_contact_queue only; already-enriched records are excluded because they are not in that queue',
      tiebreak: 'queue_index ascending, then id localeCompare',
    },
    ranked,
    selected: ranked.slice(0, limit),
  };
}

export function validateDossier(dossier, { prospects = null, ntia = null } = {}) {
  const errors = [];
  if (dossier.dataset_version !== DOSSIER_VERSION) {
    errors.push(`unsupported dossier version: ${dossier.dataset_version}`);
  }
  if (dossier.campaign_ready !== 0) errors.push('campaign_ready must remain 0');
  if (dossier.is_recipient_list !== false) errors.push('dossier must not be marked as a recipient list');
  if (!Array.isArray(dossier.writes_performed) || dossier.writes_performed.length !== 0) {
    errors.push('writes_performed must be an empty array');
  }
  if (!Array.isArray(dossier.organizations)) errors.push('organizations missing');
  if ((dossier.organizations || []).length !== TARGET_COUNT) {
    errors.push(`expected ${TARGET_COUNT} organizations, got ${dossier.organizations?.length}`);
  }

  const names = new Set();
  const ids = [];
  for (const org of dossier.organizations || []) {
    ids.push(org.id);
    if (!org.id) errors.push('organization missing id');
    if (!org.organization) errors.push(`${org.id || 'unknown'} missing organization`);
    if (names.has(org.organization)) errors.push(`duplicate organization ${org.organization}`);
    names.add(org.organization);
    if (org.campaign_ready) errors.push(`${org.organization} marked campaign_ready`);
    if (org.public_person) errors.push(`${org.organization} names a person`);
    if (org.inferred_consent) errors.push(`${org.organization} infers consent`);
    if (org.inferred_broadband_need) errors.push(`${org.organization} infers broadband need`);
    if (org.inferred_tribal_recognition) errors.push(`${org.organization} infers tribal recognition`);
    if (org.geography?.serviceability_status !== 'unverified') {
      errors.push(`${org.organization} serviceability must remain unverified`);
    }
    const contact = org.official_public_contact_path || {};
    if (!contact.kind) errors.push(`${org.organization} missing contact path kind`);
    if (!org.canonical_source_identity?.ntia_award_url) {
      errors.push(`${org.organization} missing NTIA award URL`);
    }
    if (!org.high_signal_fit?.observed_date) {
      errors.push(`${org.organization} missing observed_date`);
    }
    if (!org.internal_talking_point) {
      errors.push(`${org.organization} missing internal talking point`);
    }
    if (org.public_email && looksPersonalEmail(org.public_email)) {
      errors.push(`${org.organization} has a personal-looking mailbox`);
    }
    if (contact.kind === 'fcc_499_customer_inquiries_telephone' && !contact.switchboard) {
      errors.push(`${org.organization} FCC 499 contact missing switchboard`);
    }
    if (contact.kind === 'not_observed_on_official_source_this_pass' && contact.switchboard) {
      errors.push(`${org.organization} claimed unobserved contact but recorded a switchboard`);
    }
  }

  if (prospects && ntia) {
    if (prospects.dataset_version !== PROSPECTS_VERSION) {
      errors.push(`unexpected prospects version ${prospects.dataset_version}`);
    }
    if (ntia.dataset_version !== NTIA_VERSION) {
      errors.push(`unexpected NTIA version ${ntia.dataset_version}`);
    }
    if (prospects.campaign_ready !== 0) errors.push('prospects campaign_ready must remain 0');
    if ((prospects.remaining_contact_queue || []).length !== 238) {
      errors.push('remaining_contact_queue must remain 238; this dossier does not consume the queue');
    }
    const selection = selectPriorityOrganizations(prospects, ntia);
    const expectedIds = selection.selected.map((row) => row.id);
    if (JSON.stringify(ids) !== JSON.stringify(expectedIds)) {
      errors.push('dossier organization order does not match deterministic remaining-queue scoring');
    }
  }

  return {
    dataset_version: DOSSIER_VERSION,
    organization_count: dossier.organizations?.length || 0,
    campaign_ready: dossier.campaign_ready ?? 0,
    writes_performed: dossier.writes_performed || [],
    errors,
    ok: errors.length === 0,
  };
}

export function findRepoRoot(start) {
  let current = start;
  while (true) {
    if (existsSync(join(current, '.git'))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function main({ cwd = process.cwd() } = {}) {
  const repoRoot = findRepoRoot(cwd) || cwd;
  const prospects = loadJson(join(repoRoot, 'config/konative-tribal-broadband-prospects-v0.1.0.json'));
  const ntia = loadJson(join(repoRoot, 'config/konative-ntia-tbcp-awardees-observed-2026-08-31.json'));
  const dossier = loadJson(join(repoRoot, 'config/konative-first-contact-research-dossier-2026-08-31.json'));
  const report = validateDossier(dossier, { prospects, ntia });
  process.stdout.write(`${JSON.stringify({
    ok: report.ok,
    organizations: report.organization_count,
    campaign_ready: report.campaign_ready,
    writes_performed: report.writes_performed,
    errors: report.errors,
  })}\n`);
  return report;
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (import.meta.url === invokedPath) {
  try {
    const report = main();
    if (!report.ok) process.exitCode = 2;
  } catch (error) {
    process.stderr.write(`${error.stack || error.message || String(error)}\n`);
    process.exitCode = 1;
  }
}
