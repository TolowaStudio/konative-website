#!/usr/bin/env node
/**
 * KON-64: prove the workflows on the real n8n without sending anything.
 *
 *   motion-secret run motion-n8n-api-key N8N_API_KEY -- \
 *   motion-secret run LISTMONK-API-USER LISTMONK_API_USER -- \
 *     node scripts/n8n/verify-konative-cadence-on-n8n.mjs
 *
 * Runs after the deploy script. It creates throwaway copies behind a one-off secret header, runs
 * them, and deletes them with everything they made. No copy can start a campaign.
 *   decide  a normal slot, then the same slot with one injected bounce (raises a TEST alert)
 *   prepare builds a batch list and a DRAFT from the TEST list, then deletes both
 *   pulse   one run of the morning pulse
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

import {
  LISTMONK, PULSE_NAME, SEND_NAME, TEST_DRAFT_NAME, buildPulseWorkflow, buildSendWorkflow,
} from './build-konative-cadence-workflows.mjs';
import { alertTopicFrom, api, listWorkflows } from './deploy-konative-cadence-workflows.mjs';

const WEBHOOK_BASE = 'https://n8n.tolowastudio.com/webhook';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const master = { subject: 'TEST master (not a send)', body: 'TEST {{ UnsubscribeURL }} East Wenatchee', from_email: 'Jake Rivers <jake@gokonative.com>', content_type: 'plain', template_id: 1 };
const seeds = ['2027-01-05', '2027-01-06', '2027-01-07'].map((day, i) => ({ id: 9001 + i, name: `KON-CADENCE T1 ${day} s0 SEED`, status: 'finished', sent: 4, to_send: 4, tags: [], lists: [{ id: 5 }] }));
const slot = { now: '2027-01-12T16:00:00Z', campaigns: seeds, master };
const breach = [{ type: 'hard', campaign: { id: 9003 }, subscriber_uuid: 'simulated', created_at: '2027-01-07T20:00:00Z' }];

async function run(workflow, path, header, bodies) {
  const made = await api('POST', '/workflows', workflow);
  try {
    await api('POST', `/workflows/${made.id}/activate`);
    await pause(3000);
    const url = `${WEBHOOK_BASE}/${path}`;
    const anonymous = await fetch(url, { method: 'POST' });
    console.log(`without the secret header: HTTP ${anonymous.status}`);
    for (const [label, body] of bodies) {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...header }, body: JSON.stringify(body) });
      console.log(`--- ${label}: HTTP ${res.status}\n${(await res.text()).slice(0, 2000)}`);
    }
  } finally {
    await api('POST', `/workflows/${made.id}/deactivate`);
    // n8n refuses a delete while it is still unpublishing.
    await pause(10000);
    await api('DELETE', `/workflows/${made.id}`);
  }
}

async function listmonk(method, path) {
  const { username, password } = JSON.parse(process.env.LISTMONK_API_USER);
  const res = await fetch(`${LISTMONK}/api${path}`, { method, headers: { Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` } });
  if (!res.ok) throw new Error(`listmonk ${method} ${path} -> ${res.status}`);
  return (await res.json()).data;
}

const named = async (kind) => (await listmonk('GET', `/${kind}?per_page=all&no_body=true`)).results.filter((x) => x.name === TEST_DRAFT_NAME);

export async function verify() {
  const workflows = await listWorkflows();
  const send = workflows.find((w) => w.name === SEND_NAME);
  const pulse = workflows.find((w) => w.name === PULSE_NAME);
  console.log(`send ${send.id} active=${send.active}; pulse ${pulse.id} active=${pulse.active}`);
  const credentialOf = (w, node, type) => w.nodes.find((n) => n.name === node)?.credentials?.[type] ?? null;
  const credentials = {
    listmonk: credentialOf(send, 'Lists', 'httpBasicAuth'),
    twenty: credentialOf(send, 'Twenty opt-outs', 'httpHeaderAuth'),
    kit: credentialOf(pulse, 'Kit account', 'httpHeaderAuth'),
  };
  const alertTopic = alertTopicFrom(workflows);
  const token = randomBytes(24).toString('hex');
  const name = `TEMP KON-64 test webhook ${randomUUID().slice(0, 8)}`;
  const made = await api('POST', '/credentials', { name, type: 'httpHeaderAuth', data: { name: 'X-Test-Token', value: token } });
  const webhookAuth = { id: made.id, name };
  const header = { 'X-Test-Token': token };
  const copy = (build, extra) => {
    const webhookPath = `kon64-test-${randomUUID()}`;
    return [build({ credentials, alertTopic, webhookAuth, webhookPath, ...extra }), webhookPath];
  };
  try {
    // Page size 10 makes the opt-out read take several pages.
    const [decide, decidePath] = copy(buildSendWorkflow, { mode: 'decide', pageSize: 10 });
    await run(decide, decidePath, header, [
      ['normal slot, Tue 2027-01-12 08:00', { inject: slot }],
      ['same slot with one injected bounce', { inject: { ...slot, bounces: breach } }],
    ]);
    const [prepare, preparePath] = copy(buildSendWorkflow, { mode: 'prepare' });
    try {
      await run(prepare, preparePath, header, [['draft from the TEST list', {}]]);
      for (const c of await named('campaigns')) console.log(`draft ${c.id}: status=${c.status} sent=${c.sent}`);
    } finally {
      for (const c of (await named('campaigns')).filter((x) => x.status === 'draft')) await listmonk('DELETE', `/campaigns/${c.id}`);
      for (const l of await named('lists')) await listmonk('DELETE', `/lists/${l.id}`);
      console.log(`left behind: ${(await named('campaigns')).length} campaigns, ${(await named('lists')).length} lists`);
    }
    const [test, testPath] = copy(buildPulseWorkflow, { mode: 'test' });
    await run(test, testPath, header, [['pulse', {}]]);
  } finally {
    await api('DELETE', `/credentials/${webhookAuth.id}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await verify();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
