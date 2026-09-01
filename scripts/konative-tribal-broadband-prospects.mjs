#!/usr/bin/env node

/**
 * Validate the public-source tribal broadband prospect dataset.
 * Does not scrape, enrich privately, or invent person-level contacts.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DATASET_VERSION = 'konative-tribal-broadband-prospects-v0.1.0';
export const ROSTER_VERSION = 'konative-federal-indian-entities-2026-01899';
export const NTIA_VERSION = 'konative-ntia-tbcp-awardees-observed-2026-08-31';

const REQUIRED = [
  'organization',
  'state',
  'organization_kind',
  'official_site',
  'contact_path',
  'source_url',
  'verification_date',
  'confidence',
  'jurisdiction_notes',
  'prior_contact_or_suppression',
];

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
    throw new Error(`Refusing to write private prospect receipts inside Git repository: ${output}`);
  }
  return output;
}

export function loadDataset(path) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  if (data.dataset_version !== DATASET_VERSION) {
    throw new Error(`Unsupported dataset version: ${data.dataset_version}`);
  }
  return data;
}

export function loadJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function looksPersonalEmail(value) {
  if (!value) return false;
  const local = String(value).split('@')[0].toLowerCase();
  if (ROLE_LOCAL_PARTS.includes(local)) return false;
  if (local.includes('info') || local.includes('support') || local.includes('admin') || local.includes('office')) {
    return false;
  }
  return !local.includes('.');
}

export function validateRoster(roster) {
  const errors = [];
  if (roster.dataset_version !== ROSTER_VERSION) {
    errors.push(`unsupported roster version: ${roster.dataset_version}`);
  }
  const official = roster.official_source?.abstract_count;
  if (official !== 575) {
    errors.push(`official FR/BIA count must be the published 575, got ${official}`);
  }
  if (!Array.isArray(roster.entities) || roster.entities.length === 0) {
    errors.push('roster has no entities');
  }
  const keys = new Set();
  for (const row of roster.entities || []) {
    if (!row.legal_name) errors.push('roster row missing legal_name');
    if (!row.organization_kind) errors.push(`${row.legal_name || 'unknown'} missing organization_kind`);
    if (!row.key) errors.push(`${row.legal_name || 'unknown'} missing key`);
    if (keys.has(row.key)) errors.push(`duplicate roster key ${row.key}`);
    keys.add(row.key);
  }
  if (roster.counts?.parsed_listing_rows !== roster.entities?.length) {
    errors.push('roster parsed_listing_rows does not match entities length');
  }
  if (roster.counts?.official_federally_recognized !== 575) {
    errors.push('roster official_federally_recognized must remain 575');
  }
  if (roster.counts?.canonical_entity_rows === 575 && roster.counts?.parsed_listing_rows !== 575) {
    errors.push('do not silently coerce listing rows to the official 575 count');
  }
  return errors;
}

export function validateNtia(ntia) {
  const errors = [];
  if (ntia.dataset_version !== NTIA_VERSION) {
    errors.push(`unsupported NTIA dataset version: ${ntia.dataset_version}`);
  }
  if (!Array.isArray(ntia.organizations) || ntia.organizations.length < 200) {
    errors.push('NTIA unique organization listing looks truncated');
  }
  const kinds = new Set(ntia.organizations?.map((row) => row.organization_kind) || []);
  for (const required of ['utility_telecom', 'consortium', 'economic_development_or_enterprise', 'tribe_or_tribal_government']) {
    if (!kinds.has(required)) errors.push(`NTIA listing missing kind ${required}`);
  }
  return errors;
}

export function validateDataset(data, { roster = null, ntia = null } = {}) {
  const errors = [];
  if (!Array.isArray(data.records) || data.records.length === 0) {
    errors.push('dataset has no records');
  }
  const names = new Set();
  for (const record of data.records || []) {
    for (const field of REQUIRED) {
      if (!record[field]) errors.push(`${record.organization || 'unknown'} missing ${field}`);
    }
    if (names.has(record.organization)) errors.push(`duplicate organization ${record.organization}`);
    names.add(record.organization);
    if (record.campaign_ready) {
      errors.push(`${record.organization} marked campaign_ready without send gates`);
    }
    if (record.public_email && !record.source_url) {
      errors.push(`${record.organization} has public_email without source_url`);
    }
    if (record.public_email && record.email_kind === 'personal' && looksPersonalEmail(record.public_email) && !record.public_person) {
      errors.push(`${record.organization} treats a mailbox as personal without a named person`);
    }
    if (record.email_kind === 'personal' && record.public_email && /^(gm|info|admin|office|touawebsiteinfo)@/i.test(record.public_email)) {
      errors.push(`${record.organization} role mailbox marked personal`);
    }
    if (record.public_person && !record.source_url) {
      errors.push(`${record.organization} names a person without a source`);
    }
    if (record.organization_kind === 'tribe' && record.federal_recognition !== 'listed_on_fr_2026-01899') {
      errors.push(`${record.organization} tribe record not revalidated against FR 2026-01899`);
    }
  }
  if (!data.live_fetch_status) errors.push('live_fetch_status missing');
  if (data.live_fetch_status === 'blocked' && !data.acquisition_queue?.length) {
    errors.push('live fetch blocked but acquisition queue is empty');
  }
  if (data.live_fetch_status !== 'acquired_via_browseros_neo') {
    errors.push(`expected BrowserOS Neo acquisition, got ${data.live_fetch_status}`);
  }
  if (data.campaign_ready !== 0) {
    errors.push('campaign_ready must remain 0');
  }
  if (data.official_federal_register?.abstract_count !== 575 && data.official_federal_register?.official_count !== 575) {
    errors.push('official federally recognized count missing or not 575');
  }
  if (!Array.isArray(data.remaining_contact_queue) || data.remaining_contact_queue.length === 0) {
    errors.push('remaining_contact_queue missing; contact enrichment is partial and must be queued');
  }
  if (data.coverage?.contact_enrichment_complete) {
    errors.push('contact enrichment must not be marked complete while remaining_contact_queue is non-empty');
  }
  if (data.coverage?.full_roster_complete) {
    errors.push('full roster must not be marked complete while the 575 vs parsed-row gap is unresolved');
  }
  if (roster) errors.push(...validateRoster(roster));
  if (ntia) errors.push(...validateNtia(ntia));
  return {
    dataset_version: DATASET_VERSION,
    record_count: data.records?.length || 0,
    remaining_contact_queue: data.remaining_contact_queue?.length || 0,
    official_federally_recognized: data.official_federal_register?.official_count || data.official_federal_register?.abstract_count || null,
    live_fetch_status: data.live_fetch_status,
    live_fetch_error: data.live_fetch_error || null,
    campaign_ready: data.campaign_ready ?? 0,
    acquisition_queue: data.acquisition_queue || [],
    errors,
    ok: errors.length === 0,
  };
}

export function renderAcquisitionScript(data) {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail', 'OUT="${1:?output directory}"', 'mkdir -p "$OUT"', ''];
  for (const item of data.acquisition_queue || []) {
    lines.push(`# ${item.id}: ${item.title}`);
    lines.push(`# status=${item.status} url=${item.url}`);
    lines.push(item.command);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

function parseArgs(argv) {
  const args = {
    dataset: 'config/konative-tribal-broadband-prospects-v0.1.0.json',
    roster: 'config/konative-federal-indian-entities-2026-01899.json',
    ntia: 'config/konative-ntia-tbcp-awardees-observed-2026-08-31.json',
    outputDir: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      index += 1;
      if (index >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[index];
    };
    if (arg === '--dataset') args.dataset = next();
    else if (arg === '--roster') args.roster = next();
    else if (arg === '--ntia') args.ntia = next();
    else if (arg === '--output-dir') args.outputDir = next();
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!args.outputDir) throw new Error('--output-dir is required');
  return args;
}

export function main(argv = process.argv.slice(2), { cwd = process.cwd() } = {}) {
  const args = parseArgs(argv);
  const repoRoot = findRepoRoot(cwd) || cwd;
  const data = loadDataset(resolve(repoRoot, args.dataset));
  const roster = loadJson(resolve(repoRoot, args.roster));
  const ntia = loadJson(resolve(repoRoot, args.ntia));
  const report = validateDataset(data, { roster, ntia });
  const outputDir = assertOutputOutsideRepo(args.outputDir, repoRoot);
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  chmodSync(outputDir, 0o700);
  writeFileSync(resolve(outputDir, 'prospect-validation.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  writeFileSync(resolve(outputDir, 'acquire-public-sources.sh'), renderAcquisitionScript(data), { mode: 0o700 });
  process.stdout.write(`${JSON.stringify({
    ok: report.ok,
    records: report.record_count,
    remaining_contact_queue: report.remaining_contact_queue,
    official_federally_recognized: report.official_federally_recognized,
    live_fetch_status: report.live_fetch_status,
    campaign_ready: report.campaign_ready,
    queue: report.acquisition_queue.length,
    output_dir: outputDir,
  })}\n`);
  return report;
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  try {
    const report = main();
    if (!report.ok) process.exitCode = 2;
  } catch (error) {
    process.stderr.write(`${error.stack || error.message || String(error)}\n`);
    process.exitCode = 1;
  }
}
