#!/usr/bin/env node

/**
 * Validate the public-source tribal broadband prospect dataset.
 * Does not scrape, enrich privately, or invent person-level contacts.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DATASET_VERSION = 'konative-tribal-broadband-prospects-v0.1.0';

const REQUIRED = [
  'organization',
  'state',
  'official_site',
  'contact_path',
  'source_url',
  'verification_date',
  'confidence',
  'jurisdiction_notes',
  'prior_contact_or_suppression',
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

function looksPersonalEmail(value) {
  if (!value) return false;
  const local = String(value).split('@')[0].toLowerCase();
  return !['info', 'admin', 'administration', 'contact', 'office', 'itinfo', 'techsupport', 'fiber.questions'].includes(local)
    && !local.includes('.');
}

export function validateDataset(data) {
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
    if (record.public_email && !record.source_url) {
      errors.push(`${record.organization} has public_email without source_url`);
    }
    if (record.public_email && record.email_kind === 'personal' && looksPersonalEmail(record.public_email) && !record.public_person) {
      errors.push(`${record.organization} treats a mailbox as personal without a named person`);
    }
    if (record.email_kind === 'personal' && record.public_email && /^(gm|info|admin|office)@/i.test(record.public_email)) {
      errors.push(`${record.organization} role mailbox marked personal`);
    }
    if (record.public_person && !record.source_url) {
      errors.push(`${record.organization} names a person without a source`);
    }
  }
  if (!data.live_fetch_status) errors.push('live_fetch_status missing');
  if (data.live_fetch_status === 'blocked' && !data.acquisition_queue?.length) {
    errors.push('live fetch blocked but acquisition queue is empty');
  }
  return {
    dataset_version: DATASET_VERSION,
    record_count: data.records?.length || 0,
    live_fetch_status: data.live_fetch_status,
    live_fetch_error: data.live_fetch_error || null,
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
  const report = validateDataset(data);
  const outputDir = assertOutputOutsideRepo(args.outputDir, repoRoot);
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  chmodSync(outputDir, 0o700);
  writeFileSync(resolve(outputDir, 'prospect-validation.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  writeFileSync(resolve(outputDir, 'acquire-public-sources.sh'), renderAcquisitionScript(data), { mode: 0o700 });
  process.stdout.write(`${JSON.stringify({
    ok: report.ok,
    records: report.record_count,
    live_fetch_status: report.live_fetch_status,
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
