#!/usr/bin/env node

/**
 * KON-51: Tag Twenty companies near announced US/Canada datacenter campuses.
 *
 * Tag only — no email, drafts, sequences, or campaign enrolment.
 *
 * Modes:
 *   stage (default) read-only match + write staged.csv/json outside repo.
 *   --apply-metadata   idempotent PATCH to add DC_PROXIMITY on Company.relationshipTags.
 *   --apply            after human review: add tag + one evidence Note per company.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { AUTOMATED_LOCAL_PART, GSM_PROJECT, sha256 } from './konative-warm-path-inventory.mjs';

export const TOOL_VERSION = 'konative-dc-proximity-tag-v1.0.0';
export const NOTE_MARKER = '[konative-dc-proximity]';
export const TAG_VALUE = 'DC_PROXIMITY';
export const SCORE_THRESHOLD = 20;
export const PROXIMITY_KM = 50;
export const MAX_APPLY = 200;

export const MATCH_SCORE = Object.freeze({
  entity: 100,
  network_role: 60,
  proximity: 30,
});

export const ROBOT_DOMAIN_PARTS = Object.freeze([
  'mailchimp', 'sendgrid', 'mailgun', 'hubspot', 'salesforce', 'stripe', 'zoom.us',
  'google.com', 'microsoft.com', 'linkedin.com', 'facebook.com', 'constantcontact',
]);

export const NETWORK_KEYWORDS = Object.freeze({
  fiber: ['fiber', 'fibre', 'telecom', 'telecommunications', 'broadband', 'isp', 'network', 'cable'],
  power: ['electric', 'utility', 'utilities', 'power', 'energy', 'substation', 'transmission'],
  construction: ['construction', 'contractor', 'builders', 'engineering', 'design-build', 'ece'],
});

const norm = (v) => (v === null || v === undefined ? '' : String(v).trim());
const lower = (v) => norm(v).toLowerCase();

export function normalizeOrgName(name) {
  return lower(name)
    .replace(/[.,'"]/g, '')
    .replace(/\b(inc|llc|ltd|corp|corporation|company|co|plc|lp|llp)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const r = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return r * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function filterRecentProjects(projects, { now = new Date(), windowMonths = 24 } = {}) {
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - windowMonths);
  return projects.filter((p) => {
    const d = norm(p.announcedDate);
    if (!d) return false;
    const ann = new Date(`${d}T12:00:00Z`);
    if (Number.isNaN(ann.getTime())) return false;
    return ann >= cutoff && (p.country === 'US' || p.country === 'CA');
  });
}

/** Drop vendors and robots (K-08-style hygiene). */
export function isExcludedCompany(company) {
  const tags = (company?.relationshipTags || []).map((t) => upperTag(t));
  if (tags.includes('VENDOR')) return { excluded: true, reason: 'vendor_tag' };
  const domain = lower(company?.domainName?.primaryLinkUrl || '').replace(/^https?:\/\//, '').split('/')[0];
  if (domain) {
    const local = domain.split('@').pop()?.split('.')[0] || '';
    if (AUTOMATED_LOCAL_PART.test(`${local}@`)) return { excluded: true, reason: 'automated_domain' };
    if (ROBOT_DOMAIN_PARTS.some((p) => domain === p || domain.endsWith(`.${p}`) || domain.startsWith(`${p}.`))) {
      return { excluded: true, reason: 'robot_domain' };
    }
  }
  const name = lower(company?.name);
  if (/newsletter|mailer|billing system|saas platform/i.test(name)) return { excluded: true, reason: 'robot_name' };
  return { excluded: false };
}

function upperTag(t) {
  if (typeof t === 'string') return t.toUpperCase();
  if (t && typeof t === 'object') return norm(t.value || t.name).toUpperCase();
  return '';
}

export function companyCoordinates(company, geocodeCache = {}) {
  const addr = company?.address || {};
  const lat = addr.addressLat;
  const lng = addr.addressLng;
  if (typeof lat === 'number' && typeof lng === 'number') return { lat, lng, source: 'address' };
  const city = norm(addr.addressCity);
  const state = norm(addr.addressState);
  const country = norm(addr.addressCountry) || 'US';
  if (!city) return null;
  const key = `${lower(city)}|${lower(state)}|${lower(country)}`;
  const cached = geocodeCache[key];
  if (cached && typeof cached.lat === 'number' && typeof cached.lng === 'number') {
    return { lat: cached.lat, lng: cached.lng, source: 'geocode_cache' };
  }
  return null;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function namesMatch(a, b) {
  const na = normalizeOrgName(a);
  const nb = normalizeOrgName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (shorter.length < 4) return false;
  const re = new RegExp(`(^|[^a-z0-9])${escapeRe(shorter)}([^a-z0-9]|$)`);
  return re.test(longer);
}

export function entityMatch(company, project) {
  const companyName = norm(company?.name);
  const needles = [project.developer, ...(project.entityNames || [])];
  for (const n of needles) {
    if (namesMatch(companyName, n)) {
      return { match: true, detail: n };
    }
  }
  return { match: false };
}

function textHaystack(company) {
  return [
    company?.name,
    company?.vertical,
    company?.domainName?.primaryLinkUrl,
  ].map(lower).join(' ');
}

export function networkRoleMatch(company, project) {
  const hay = textHaystack(company);
  const companyState = norm(company?.address?.addressState);
  const projectState = norm(project.stateProvince);
  const sameState = companyState && projectState && companyState === projectState;
  if (!sameState) {
    const coords = companyCoordinates(company);
    if (!coords || typeof project.lat !== 'number') return { match: false };
    if (haversineKm(coords.lat, coords.lng, project.lat, project.lng) > PROXIMITY_KM) return { match: false };
  }
  for (const [role, words] of Object.entries(NETWORK_KEYWORDS)) {
    if (words.some((w) => hay.includes(w))) return { match: true, role };
  }
  return { match: false };
}

export function proximityMatch(company, project) {
  const coords = companyCoordinates(company);
  if (!coords || typeof project.lat !== 'number' || typeof project.lng !== 'number') return { match: false };
  const distanceKm = haversineKm(coords.lat, coords.lng, project.lat, project.lng);
  if (distanceKm > PROXIMITY_KM) return { match: false };
  return { match: true, distanceKm };
}

export function scoreForMatchType(matchType) {
  if (matchType === 'entity') return MATCH_SCORE.entity;
  if (matchType === 'network_role') return MATCH_SCORE.network_role;
  if (matchType === 'proximity') return MATCH_SCORE.proximity;
  throw new Error(`Unknown match type: ${matchType}`);
}

/** Pure: best match per company×project pair. */
export function matchCompanyToProject(company, project, geocodeCache) {
  const ent = entityMatch(company, project);
  if (ent.match) {
    return {
      match_type: 'entity',
      score: scoreForMatchType('entity'),
      project_id: project.id,
      project: project.project,
      distance_km: null,
      source_url: project.sourceUrl,
      state_province: project.stateProvince,
    };
  }
  const net = networkRoleMatch(company, project);
  if (net.match) {
    const prox = proximityMatch(company, project);
    return {
      match_type: 'network_role',
      score: scoreForMatchType('network_role'),
      project_id: project.id,
      project: project.project,
      distance_km: prox.match ? prox.distanceKm : null,
      source_url: project.sourceUrl,
      state_province: project.stateProvince,
    };
  }
  const prox = proximityMatch(company, project);
  if (prox.match) {
    return {
      match_type: 'proximity',
      score: scoreForMatchType('proximity'),
      project_id: project.id,
      project: project.project,
      distance_km: prox.distanceKm,
      source_url: project.sourceUrl,
      state_province: project.stateProvince,
    };
  }
  return null;
}

export function buildStagedMatches(companies, projects, { geocodeCache = {}, threshold = SCORE_THRESHOLD } = {}) {
  const excluded = [];
  const rows = [];
  for (const company of companies) {
    if (!norm(company?.id)) continue;
    const ex = isExcludedCompany(company);
    if (ex.excluded) {
      excluded.push({ company_id: company.id, company_name: norm(company.name), reason: ex.reason });
      continue;
    }
    let best = null;
    for (const project of projects) {
      const hit = matchCompanyToProject(company, project, geocodeCache);
      if (!hit) continue;
      if (!best || hit.score > best.score) best = hit;
    }
    if (best && best.score >= threshold) {
      rows.push({
        company_id: company.id,
        company_name: norm(company.name),
        match_type: best.match_type,
        project: best.project,
        project_id: best.project_id,
        distance_km: best.distance_km,
        source_url: best.source_url,
        score: best.score,
        state_province: best.state_province,
      });
    }
  }
  rows.sort((a, b) => b.score - a.score || norm(a.company_name).localeCompare(norm(b.company_name)));
  return { rows, excluded, counts: summarizeMatches(rows) };
}

export function summarizeMatches(rows) {
  const byMatch = {};
  const byState = {};
  for (const r of rows) {
    byMatch[r.match_type] = (byMatch[r.match_type] || 0) + 1;
    const st = norm(r.state_province) || 'unknown';
    byState[st] = (byState[st] || 0) + 1;
  }
  return { total: rows.length, by_match_type: byMatch, by_state: byState };
}

export function mergeRelationshipTags(existing, add = TAG_VALUE) {
  const set = new Set((existing || []).map((t) => upperTag(t)).filter(Boolean));
  set.add(add);
  return [...set];
}

export function noteTitle(runId) {
  return `${NOTE_MARKER} ${runId}`;
}

export function noteBody(row, runId) {
  const dist = row.distance_km == null ? 'n/a' : `${row.distance_km.toFixed(1)} km`;
  return [
    `${NOTE_MARKER} Datacenter proximity evidence (run ${runId}).`,
    `Match: **${row.match_type}** (score ${row.score}).`,
    `Project: ${row.project}.`,
    `Distance: ${dist}.`,
    `Source: ${row.source_url}`,
    'Tag only. Not outreach approval.',
  ].join('\n');
}

/** Idempotent apply plan: skip companies that already have marker note or tag. */
export function planApply(stagedRows, { existingNoteCompanyIds = [], existingTaggedIds = [] } = {}, { limit = MAX_APPLY } = {}) {
  const noted = new Set(existingNoteCompanyIds);
  const tagged = new Set(existingTaggedIds);
  const create = [];
  const tagOnly = [];
  const skip = [];
  for (const row of stagedRows) {
    if (noted.has(row.company_id)) {
      skip.push({ company_id: row.company_id, reason: 'note_exists' });
      continue;
    }
    if (tagged.has(row.company_id)) tagOnly.push(row.company_id);
    create.push(row);
    if (create.length >= limit) break;
  }
  return { create, tagOnly, skip, remaining: Math.max(0, stagedRows.length - noted.size - create.length) };
}

export function verifyApproval(stagedText, approvalSha) {
  if (!approvalSha) throw new Error('--apply requires --approval-sha256 of the reviewed staged file');
  if (sha256(stagedText) !== lower(approvalSha)) {
    throw new Error('Approval hash does not match the staged file; refusing to write');
  }
}

export function assertOutputOutsideRepo(outputDir, repoRoot) {
  const rel = relative(resolve(repoRoot), resolve(outputDir));
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error(`Refusing to write private CRM artifacts inside Git repository: ${resolve(outputDir)}`);
  }
  return resolve(outputDir);
}

function writePrivate(path, content) {
  writeFileSync(path, content, { encoding: 'utf8', mode: 0o600 });
  chmodSync(path, 0o600);
}

export async function fetchGraphql(baseUrl, token, query, variables = {}) {
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}/graphql`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.errors?.length || !body.data) {
    const messages = (body.errors || []).map((e) => (typeof e?.message === 'string' ? e.message : JSON.stringify(e?.message ?? e)));
    throw new Error(`Twenty GraphQL ${messages.length ? messages.join('; ') : `HTTP ${response.status}`}`);
  }
  return body.data;
}

export function loadProjectsFile(repoRoot, pathArg) {
  const path = pathArg ? resolve(pathArg) : resolve(repoRoot, 'config/konative-dc-proximity-projects.json');
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const projects = raw.projects || raw;
  if (!Array.isArray(projects)) throw new Error('Projects file must contain a projects array');
  return { meta: raw, projects };
}

export function loadRelationshipTagsMetadata(repoRoot) {
  const path = resolve(repoRoot, 'config/twenty-company-relationship-tags.json');
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function buildMetadataPatchOptions(existingOptions, requiredOption) {
  const options = [...(existingOptions || [])];
  if (options.some((o) => norm(o.value).toUpperCase() === requiredOption.value)) return { options, changed: false };
  options.push({
    color: requiredOption.color || 'turquoise',
    label: requiredOption.label,
    value: requiredOption.value,
    position: options.length,
  });
  return { options, changed: true };
}

export async function ensureDcProximityMetadata({ baseUrl, token, repoRoot, dryRun = true }) {
  const spec = loadRelationshipTagsMetadata(repoRoot);
  const fieldId = spec.fieldMetadataId;
  if (!fieldId) throw new Error('fieldMetadataId missing in config/twenty-company-relationship-tags.json');
  const get = await fetch(`${baseUrl.replace(/\/$/, '')}/rest/metadata/fields/${fieldId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const field = await get.json();
  if (!get.ok) throw new Error(`Could not read relationshipTags metadata (${get.status})`);
  const { options, changed } = buildMetadataPatchOptions(field.options, spec.requiredOption);
  if (!changed) return { changed: false, values: options.map((o) => o.value) };
  if (dryRun) return { changed: true, dryRun: true, values: options.map((o) => o.value) };
  const patch = await fetch(`${baseUrl.replace(/\/$/, '')}/rest/metadata/fields/${fieldId}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ options }),
  });
  const body = await patch.json();
  if (!patch.ok) throw new Error(`Metadata PATCH failed (${patch.status}): ${JSON.stringify(body).slice(0, 200)}`);
  return { changed: true, values: options.map((o) => o.value) };
}

export async function introspectRelationshipTagEnum(baseUrl, token) {
  const q = `query { t: __type(name: "CompanyRelationshipTagsEnum") { enumValues { name } } }`;
  const data = await fetchGraphql(baseUrl, token, q);
  return (data.t?.enumValues || []).map((v) => v.name);
}

export function buildReport(staged, runId) {
  const top = staged.rows.slice(0, 25);
  const lines = [
    `# Konative DC proximity tag report (${runId})`,
    '',
    `Tool: ${TOOL_VERSION}. Tag only — no outreach.`,
    '',
    '## Counts by match type',
    ...Object.entries(staged.counts.by_match_type).map(([k, v]) => `- ${k}: ${v}`),
    '',
    '## Counts by state/province',
    ...Object.entries(staged.counts.by_state).sort((a, b) => b[1] - a[1]).map(([k, v]) => `- ${k}: ${v}`),
    '',
    '## Top 25 by score',
    '',
    '| Score | Company | Match | Project | State |',
    '| ---: | --- | --- | --- | --- |',
    ...top.map((r) => `| ${r.score} | ${r.company_name.replace(/\|/g, '/')} | ${r.match_type} | ${r.project.replace(/\|/g, '/')} | ${r.state_province} |`),
    '',
  ];
  return `${lines.join('\n')}\n`;
}

const COMPANIES_QUERY = `query DcProximityCompanies($after: String) {
  companies(first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    totalCount
    edges { node {
      id name relationshipTags vertical
      domainName { primaryLinkUrl }
      address { addressCity addressState addressCountry addressLat addressLng }
    } }
  }
}`;

async function readCompanies({ baseUrl, token }) {
  const companies = [];
  let after = null;
  do {
    const data = await fetchGraphql(baseUrl, token, COMPANIES_QUERY, { after });
    companies.push(...data.companies.edges.map((e) => e.node));
    after = data.companies.pageInfo.hasNextPage ? data.companies.pageInfo.endCursor : null;
    if (after) await new Promise((r) => setTimeout(r, 700));
  } while (after);
  return companies;
}

async function snapshotOutboundCounts(baseUrl, token) {
  const q = `query { messageCampaigns { totalCount } messages { totalCount } }`;
  const data = await fetchGraphql(baseUrl, token, q);
  return {
    message_campaigns: data.messageCampaigns?.totalCount ?? null,
    messages: data.messages?.totalCount ?? null,
  };
}

const SECRET_NAME = /^[A-Za-z0-9_-]{1,255}$/;

export function resolveToken(args, env = process.env, spawn = spawnSync) {
  const fromEnv = norm(env.TWENTY_API_TOKEN);
  if (fromEnv) return fromEnv;
  if (!args.tokenSecret) throw new Error('TWENTY_API_TOKEN is required (or pass --token-secret <Secret Manager name>)');
  if (!SECRET_NAME.test(args.tokenSecret)) throw new Error('--token-secret must be a plain Secret Manager secret name');
  const r = spawn('gcloud', ['secrets', 'versions', 'access', 'latest', `--secret=${args.tokenSecret}`, `--project=${GSM_PROJECT}`],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30000 });
  const token = norm(r?.stdout);
  if (r?.status !== 0 || !token) throw new Error(`Could not read secret ${args.tokenSecret} from Secret Manager (exit ${r?.status ?? 'none'})`);
  return token;
}

export function parseArgs(argv) {
  const args = { baseUrl: 'https://crm.tolowastudio.com', apply: false, applyMetadata: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => { i += 1; if (i >= argv.length) throw new Error(`Missing value for ${arg}`); return argv[i]; };
    if (arg === '--output-dir') args.outputDir = next();
    else if (arg === '--base-url') args.baseUrl = next();
    else if (arg === '--projects') args.projects = next();
    else if (arg === '--geocode-cache') args.geocodeCache = next();
    else if (arg === '--staged') args.staged = next();
    else if (arg === '--approval-sha256') args.approvalSha = next();
    else if (arg === '--run-id') args.runId = next();
    else if (arg === '--limit') args.limit = Number(next());
    else if (arg === '--token-secret') args.tokenSecret = next();
    else if (arg === '--apply') args.apply = true;
    else if (arg === '--apply-metadata') args.applyMetadata = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!args.outputDir) throw new Error('--output-dir is required');
  if (args.apply && !args.staged) throw new Error('--apply requires --staged');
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

function stagedToCsv(rows) {
  const header = ['company_id', 'company_name', 'match_type', 'project', 'distance_km', 'source_url', 'score'];
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return s.includes(',') || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `${[header.join(',')].concat(rows.map((r) => header.map((h) => esc(r[h])).join(','))).join('\n')}\n`;
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const token = resolveToken(args);
  const repoRoot = findRepoRoot(dirname(fileURLToPath(import.meta.url))) || process.cwd();
  const outputDir = assertOutputOutsideRepo(args.outputDir, repoRoot);
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  chmodSync(outputDir, 0o700);
  const runId = args.runId || `dc-proximity-${new Date().toISOString().slice(0, 10)}`;

  if (args.applyMetadata) {
    const result = await ensureDcProximityMetadata({ baseUrl: args.baseUrl, token, repoRoot, dryRun: false });
    process.stdout.write(`${JSON.stringify({ mode: 'apply-metadata', ...result })}\n`);
    return;
  }

  if (!args.apply) {
    const { projects: allProjects, meta } = loadProjectsFile(repoRoot, args.projects);
    const projects = filterRecentProjects(allProjects, { windowMonths: meta.windowMonths || 24 });
    const geocodeCache = args.geocodeCache
      ? JSON.parse(readFileSync(resolve(args.geocodeCache), 'utf8'))
      : {};
    const companies = await readCompanies({ baseUrl: args.baseUrl, token });
    const staged = buildStagedMatches(companies, projects, { geocodeCache });
    const payload = {
      tool_version: TOOL_VERSION,
      run_id: runId,
      project_source: args.projects || 'config/konative-dc-proximity-projects.json',
      projects_in_window: projects.length,
      companies_read: companies.length,
      ...staged,
    };
    writePrivate(resolve(outputDir, 'staged.json'), `${JSON.stringify(payload, null, 2)}\n`);
    writePrivate(resolve(outputDir, 'staged.csv'), stagedToCsv(staged.rows));
    writePrivate(resolve(outputDir, 'report.md'), buildReport(staged, runId));
    const hash = sha256(readFileSync(resolve(outputDir, 'staged.json'), 'utf8'));
    process.stdout.write(`${JSON.stringify({ mode: 'stage', ...staged.counts, sha256: hash, excluded: staged.excluded.length })}\n`);
    return;
  }

  const stagedText = readFileSync(resolve(args.staged), 'utf8');
  verifyApproval(stagedText, args.approvalSha);
  const staged = JSON.parse(stagedText);
  const enumValues = await introspectRelationshipTagEnum(args.baseUrl, token);
  if (!enumValues.includes(TAG_VALUE)) {
    throw new Error(`${TAG_VALUE} not in CompanyRelationshipTagsEnum; run --apply-metadata first`);
  }
  const beforeCounts = await snapshotOutboundCounts(args.baseUrl, token);
  const notes = await fetchGraphql(args.baseUrl, token,
    `query { notes(first: 200, filter: { title: { like: "${NOTE_MARKER}%" } }) { edges { node { id title noteTargets { edges { node { targetCompanyId } } } } } } }`);
  const existingNoteCompanyIds = notes.notes.edges.flatMap((e) => e.node.noteTargets.edges.map((t) => t.node.targetCompanyId)).filter(Boolean);
  const existingTaggedIds = [];
  const limit = Number.isInteger(args.limit) && args.limit > 0 ? Math.min(args.limit, MAX_APPLY) : MAX_APPLY;
  const plan = planApply(staged.rows || [], { existingNoteCompanyIds, existingTaggedIds }, { limit });
  const created = [];
  const tagUpdates = [];
  try {
    for (const row of plan.create) {
      const company = await fetchGraphql(args.baseUrl, token,
        `query($id: UUID!) { company(filter: { id: { eq: $id } }) { id relationshipTags } }`, { id: row.company_id });
      const current = company.company?.relationshipTags || [];
      const merged = mergeRelationshipTags(current);
      if (!current.map((t) => upperTag(t)).includes(TAG_VALUE)) {
        await fetchGraphql(args.baseUrl, token,
          'mutation($id: UUID!, $data: CompanyUpdateInput!) { updateCompany(id: $id, data: $data) { id relationshipTags } }',
          { id: row.company_id, data: { relationshipTags: merged } });
        tagUpdates.push(row.company_id);
      }
      const note = await fetchGraphql(args.baseUrl, token,
        'mutation($data: NoteCreateInput!) { createNote(data: $data) { id title } }',
        { data: { title: noteTitle(runId), bodyV2: { markdown: noteBody(row, runId) } } });
      const noteId = note.createNote.id;
      await fetchGraphql(args.baseUrl, token,
        'mutation($data: NoteTargetCreateInput!) { createNoteTarget(data: $data) { id } }',
        { data: { noteId, targetCompanyId: row.company_id } });
      created.push({ company_id: row.company_id, note_id: noteId });
    }
  } finally {
    const afterCounts = await snapshotOutboundCounts(args.baseUrl, token);
    writePrivate(resolve(outputDir, 'apply-result.json'), `${JSON.stringify({
      tool_version: TOOL_VERSION,
      run_id: runId,
      created,
      tag_updates: tagUpdates,
      skipped: plan.skip,
      before_counts: beforeCounts,
      after_counts: afterCounts,
      undo: 'deleteNote for each note_id; remove DC_PROXIMITY tag manually if needed',
    }, null, 2)}\n`);
  }
  process.stdout.write(`${JSON.stringify({ mode: 'apply', notes_created: created.length, tags_updated: tagUpdates.length })}\n`);
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) main().catch((error) => {
  process.stderr.write(`${error.stack || error.message || String(error)}\n`);
  process.exitCode = 1;
});