#!/usr/bin/env node
/**
 * KON-64: create or update the two workflows on n8n. Never activates the send workflow, and
 * refuses to change it while it is active.
 *
 *   motion-secret run motion-n8n-api-key N8N_API_KEY -- \
 *   motion-secret run LISTMONK-API-USER LISTMONK_API_USER -- \
 *     node scripts/n8n/deploy-konative-cadence-workflows.mjs [--activate-pulse] [--pulse-only]
 *
 * LISTMONK_API_USER creates the n8n credential, or updates it after a password change.
 * To connect Kit, also set KONATIVE_KIT_API_KEY (a key for konative@tolowa.net).
 * --pulse-only leaves the send workflow and its listmonk login alone, for changes after KON-62 has
 * activated it.
 * The alert topic is copied from the fleet's error-alert workflow (or KONATIVE_ALERT_TOPIC).
 */
import { pathToFileURL } from 'node:url';

import {
  DEFAULT_CREDENTIALS, ERROR_WORKFLOW_ID, PULSE_NAME, SEND_NAME, buildPulseWorkflow, buildSendWorkflow,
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

/**
 * The credential our own two workflows already use. Another workflow's credential of the same name
 * is not ours to reuse or overwrite.
 */
function ownCredential(own, nodeType, name) {
  const found = new Map(own
    .flatMap((wf) => wf.nodes)
    .map((node) => node.credentials?.[nodeType])
    .filter((c) => c?.name === name)
    .map((c) => [c.id, c]));
  if (found.size > 1) throw new Error(`The Konative workflows point at ${found.size} different credentials named ${name}: fix that on n8n first`);
  return [...found.values()][0] ?? null;
}

/** Refresh the found credential when new data is given, or create one. */
async function ensureCredential(found, nodeType, name, data, opts) {
  if (found) {
    if (data) await api('PATCH', `/credentials/${found.id}`, { data }, opts);
    return found;
  }
  if (!data) return null;
  const created = await api('POST', '/credentials', { name, type: nodeType, data }, opts);
  return { id: created.id, name };
}

/** The ntfy topic is effectively a password, so it comes from n8n and never from this repository. */
export function alertTopicFrom(workflows, env = process.env) {
  if (env.KONATIVE_ALERT_TOPIC) return env.KONATIVE_ALERT_TOPIC;
  const errorAlerts = workflows.find((w) => w.id === ERROR_WORKFLOW_ID);
  for (const node of errorAlerts?.nodes ?? []) {
    const topic = /^https:\/\/ntfy\.sh\/([A-Za-z0-9_-]+)$/.exec(node.parameters?.url ?? '')?.[1];
    if (topic) return topic;
  }
  throw new Error('No alert topic: set KONATIVE_ALERT_TOPIC');
}

export async function deploy({ activatePulse = false, pulseOnly = false, env = process.env, fetchImpl = fetch } = {}) {
  const opts = { env, fetchImpl };
  const existing = await listWorkflows(opts);
  const named = (name) => {
    const matches = existing.filter((w) => w.name === name);
    if (matches.length > 1) throw new Error(`${matches.length} workflows are named ${name}`);
    return matches[0];
  };
  const liveSend = named(SEND_NAME);
  const livePulse = named(PULSE_NAME);
  // Checked before anything is written.
  if (liveSend?.active && !pulseOnly) {
    throw new Error('The send workflow is active. Refusing to change it: use --pulse-only, or deactivate it first.');
  }
  const alertTopic = alertTopicFrom(existing, env);

  let listmonkData = null;
  if (env.LISTMONK_API_USER) {
    const parsed = JSON.parse(env.LISTMONK_API_USER);
    listmonkData = { user: parsed.username, password: parsed.password, allowedHttpRequestDomains: 'domains', allowedDomains: 'lists.gokonative.com' };
  }
  // Both are looked up before either is written.
  const own = [liveSend, livePulse].filter(Boolean);
  const listmonkName = DEFAULT_CREDENTIALS.listmonk.name;
  const kitName = 'Konative Kit API key';
  const foundListmonk = ownCredential(own, 'httpBasicAuth', listmonkName);
  const foundKit = ownCredential(own, 'httpHeaderAuth', kitName);
  // Both workflows share this credential, so a pulse-only run must not change the sender's login.
  const listmonkRefresh = pulseOnly && foundListmonk ? null : listmonkData;
  const listmonk = await ensureCredential(foundListmonk, 'httpBasicAuth', listmonkName, listmonkRefresh, opts);
  if (!listmonk) throw new Error('No listmonk credential on n8n yet: set LISTMONK_API_USER');
  const kit = await ensureCredential(
    foundKit,
    'httpHeaderAuth',
    kitName,
    env.KONATIVE_KIT_API_KEY
      ? { name: 'X-Kit-Api-Key', value: env.KONATIVE_KIT_API_KEY, allowedHttpRequestDomains: 'domains', allowedDomains: 'api.kit.com' }
      : null,
    opts,
  );
  const credentials = { ...DEFAULT_CREDENTIALS, listmonk, kit };

  const upsert = (current, workflow) =>
    current ? api('PUT', `/workflows/${current.id}`, workflow, opts) : api('POST', '/workflows', workflow, opts);
  const send = pulseOnly ? liveSend : await upsert(liveSend, buildSendWorkflow({ credentials, alertTopic }));
  const pulse = await upsert(livePulse, buildPulseWorkflow({ credentials, alertTopic }));
  if (activatePulse) await api('POST', `/workflows/${pulse.id}/activate`, null, opts);

  const readBack = async (id) => {
    const w = await api('GET', `/workflows/${id}`, null, opts);
    return { id: w.id, name: w.name, active: w.active };
  };
  const sendState = send ? await readBack(send.id) : null;
  if (sendState?.active && !pulseOnly) throw new Error(`The send workflow ${sendState.id} reads back active. Deactivate it now.`);
  return { send: sendState, pulse: await readBack(pulse.id), kitConnected: Boolean(kit), listmonkRefreshed: Boolean(foundListmonk && listmonkRefresh) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const flags = { activatePulse: process.argv.includes('--activate-pulse'), pulseOnly: process.argv.includes('--pulse-only') };
    console.log(JSON.stringify(await deploy(flags), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
