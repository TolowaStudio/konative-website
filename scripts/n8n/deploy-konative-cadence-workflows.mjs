#!/usr/bin/env node
/**
 * KON-64: create or update the two workflows on n8n. Never activates the send workflow.
 *
 *   motion-secret run motion-n8n-api-key N8N_API_KEY -- \
 *   motion-secret run LISTMONK-API-USER LISTMONK_API_USER -- \
 *     node scripts/n8n/deploy-konative-cadence-workflows.mjs [--activate-pulse]
 *
 * LISTMONK_API_USER is only needed the first time (it creates the n8n credential).
 * To connect Kit, also set KONATIVE_KIT_API_KEY (a key for konative@tolowa.net).
 */
import { pathToFileURL } from 'node:url';

import {
  DEFAULT_CREDENTIALS, PULSE_NAME, SEND_NAME, buildPulseWorkflow, buildSendWorkflow,
} from './build-konative-cadence-workflows.mjs';

const BASE = 'https://n8n.tolowastudio.com/api/v1';

export async function api(method, path, body, { fetchImpl = fetch, env = process.env } = {}) {
  const res = await fetchImpl(`${BASE}${path}`, {
    method,
    headers: { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`n8n ${method} ${path} -> ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.status === 204 ? null : res.json();
}

export async function listWorkflows(opts) {
  const all = [];
  let cursor = '';
  do {
    const page = await api('GET', `/workflows?limit=250${cursor ? `&cursor=${cursor}` : ''}`, null, opts);
    all.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor);
  return all;
}

/** Reuse the credential a live workflow already points at; create it only when none does. */
async function ensureCredential(existing, nodeType, name, data, opts) {
  for (const wf of existing) {
    for (const node of wf.nodes) {
      const found = node.credentials?.[nodeType];
      if (found?.name === name) return found;
    }
  }
  if (!data) return null;
  const created = await api('POST', '/credentials', { name, type: nodeType, data }, opts);
  return { id: created.id, name };
}

export async function deploy({ activatePulse = false, env = process.env, fetchImpl = fetch } = {}) {
  const opts = { env, fetchImpl };
  const existing = await listWorkflows(opts);
  let listmonkData = null;
  if (env.LISTMONK_API_USER) {
    const parsed = JSON.parse(env.LISTMONK_API_USER);
    listmonkData = { user: parsed.username, password: parsed.password, allowedHttpRequestDomains: 'domains', allowedDomains: 'lists.gokonative.com' };
  }
  const listmonk = await ensureCredential(existing, 'httpBasicAuth', DEFAULT_CREDENTIALS.listmonk.name, listmonkData, opts);
  if (!listmonk) throw new Error('No listmonk credential on n8n yet: set LISTMONK_API_USER');
  const kit = await ensureCredential(
    existing,
    'httpHeaderAuth',
    'Konative Kit API key',
    env.KONATIVE_KIT_API_KEY
      ? { name: 'X-Kit-Api-Key', value: env.KONATIVE_KIT_API_KEY, allowedHttpRequestDomains: 'domains', allowedDomains: 'api.kit.com' }
      : null,
    opts,
  );
  const credentials = { ...DEFAULT_CREDENTIALS, listmonk, kit };

  const upsert = async (name, workflow) => {
    const matches = existing.filter((w) => w.name === name);
    if (matches.length > 1) throw new Error(`${matches.length} workflows are named ${name}`);
    if (matches[0]) return api('PUT', `/workflows/${matches[0].id}`, workflow, opts);
    return api('POST', '/workflows', workflow, opts);
  };
  const send = await upsert(SEND_NAME, buildSendWorkflow({ credentials }));
  const pulse = await upsert(PULSE_NAME, buildPulseWorkflow({ credentials }));
  if (activatePulse) await api('POST', `/workflows/${pulse.id}/activate`, null, opts);

  const readBack = async (id) => {
    const w = await api('GET', `/workflows/${id}`, null, opts);
    return { id: w.id, name: w.name, active: w.active };
  };
  return { send: await readBack(send.id), pulse: await readBack(pulse.id), kitConnected: Boolean(kit) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await deploy({ activatePulse: process.argv.includes('--activate-pulse') }), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
