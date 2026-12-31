#!/usr/bin/env node
/**
 * KON-64: build the two n8n workflows from konative-cadence-lib.mjs.
 *
 *   node scripts/n8n/build-konative-cadence-workflows.mjs   # rewrite the JSON in docs/operations/n8n
 *
 * The send workflow is built inactive and stays that way until KON-62.
 * This repository is public: the alert topic is filled in at deploy time, never committed.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { KIT_ACCOUNT_EMAIL, TEST_LIST_ID } from './konative-cadence-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const OUTPUT_DIR = resolve(here, '../../docs/operations/n8n');

export const LISTMONK = 'https://lists.gokonative.com';
export const TWENTY = 'https://crm.tolowastudio.com/graphql';
export const KIT = 'https://api.kit.com/v4';
export const TOPIC_PLACEHOLDER = 'REPLACE_WITH_ALERT_TOPIC';
export const TEST_DRAFT_NAME = 'TEMP KON-64 payload test';
export const ERROR_WORKFLOW_ID = 'vxDBLCUeCKUx9P21';
// A number, not `all`: before v6.0.0 listmonk turns `all` into LIMIT 0 on bounces only, and answers "no bounces".
// Far above the real row count; a page that is still short is rejected by the total check.
export const BOUNCES_QUERY = 'bounces?per_page=1000000';
export const SEND_NAME = 'Konative daily send cadence (KON-64, inactive until KON-62)';
export const PULSE_NAME = 'Konative morning pulse (KON-64)';
export const DEFAULT_CREDENTIALS = {
  listmonk: { id: 'REPLACE_LISTMONK_CREDENTIAL_ID', name: 'Konative listmonk API (lists.gokonative.com)' },
  twenty: { id: 'fEIO5rp9LHoCfnMy', name: 'Twenty CRM API Token (refreshed 2026-07-01)' },
  kit: null,
};

const library = () =>
  readFileSync(resolve(here, 'konative-cadence-lib.mjs'), 'utf8').replace(/^export /gm, '');

function graph() {
  const nodes = [];
  const connections = {};
  let x = 0;
  const node = (name, type, typeVersion, parameters, extra = {}) => {
    nodes.push({ id: `kon64-${nodes.length + 1}`, name, type: `n8n-nodes-base.${type}`, typeVersion, position: [(x += 220), 300], parameters, ...extra });
    return name;
  };
  const link = (from, to, output = 0) => {
    const main = (connections[from] ??= { main: [] }).main;
    while (main.length <= output) main.push([]);
    main[output].push({ node: to, type: 'main', index: 0 });
  };
  const chain = (...names) => names.slice(1).forEach((name, i) => link(names[i], name));
  return { nodes, connections, node, link, chain };
}

function helpers(g, credentials) {
  const auth = {
    listmonk: { type: 'httpBasicAuth', credential: credentials.listmonk },
    twenty: { type: 'httpHeaderAuth', credential: credentials.twenty },
    kit: { type: 'httpHeaderAuth', credential: credentials.kit },
  };
  const http = (name, { method = 'GET', url, body, who, extra = {}, options = {} }) => {
    const a = who ? auth[who] : null;
    return g.node(name, 'httpRequest', 4.2, {
      method,
      url,
      ...(a ? { authentication: 'genericCredentialType', genericAuthType: a.type } : {}),
      ...(body ? { sendBody: true, specifyBody: 'json', jsonBody: body } : {}),
      options: { timeout: 30000, ...options },
      ...extra,
    }, { executeOnce: true, ...(a ? { credentials: { [a.type]: a.credential } } : {}) });
  };
  const code = (name, jsCode) => g.node(name, 'code', 2, { jsCode }, { executeOnce: true });
  const when = (name, expression) =>
    g.node(name, 'if', 2, {
      conditions: {
        options: { caseSensitive: true, typeValidation: 'loose', version: 2 },
        combinator: 'and',
        conditions: [{ id: name, leftValue: expression, rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }],
      },
      options: {},
    });
  /** A paginated Twenty query: one output item per page. */
  const twentyPages = (name, field, query) =>
    g.node(name, 'httpRequest', 4.2, {
      method: 'POST',
      url: TWENTY,
      authentication: 'genericCredentialType',
      genericAuthType: auth.twenty.type,
      sendBody: true,
      contentType: 'json',
      specifyBody: 'keypair',
      bodyParameters: { parameters: [{ name: 'query', value: query }, { name: 'variables', value: '={{ { after: null } }}' }] },
      options: {
        timeout: 30000,
        pagination: {
          pagination: {
            paginationMode: 'updateAParameterInEachRequest',
            parameters: { parameters: [{ type: 'body', name: 'variables', value: `={{ { after: $pageCount === 0 ? null : $response.body.data.${field}.pageInfo.endCursor } }}` }] },
            paginationCompleteWhen: 'other',
            completeExpression: `={{ !$response.body.data || !$response.body.data.${field}.pageInfo.hasNextPage }}`,
            limitPagesFetched: true,
            maxRequests: 100,
          },
        },
      },
    }, { executeOnce: true, credentials: { [auth.twenty.type]: auth.twenty.credential } });
  return { http, code, when, twentyPages };
}

export function peopleQuery(pageSize) {
  return `query($after: String) { people(first: ${pageSize}, after: $after, filter: { or: [ { doNotContact: { eq: true } }, { mailable: { eq: false } }, { outreachStatus: { in: [OPTED_OUT, QUEUED] } } ] }) { pageInfo { hasNextPage endCursor } edges { node { id emails { primaryEmail additionalEmails } } } } }`;
}

export const NOTES_QUERY =
  'query($after: String) { notes(first: 50, after: $after, filter: { title: { eq: "konative-suppression:july-2026-bulk" } }) { pageInfo { hasNextPage endCursor } edges { node { noteTargets { pageInfo { hasNextPage } edges { node { targetPerson { id emails { primaryEmail additionalEmails } } } } } } } } }';

const ALERT_CODE = `
const decision = $('Decide').first().json;
const seen = $getWorkflowStaticData('global');
seen.alerted = seen.alerted || {};
return decision.alerts
  .filter((a) => { const key = a.code + ':' + decision.today; if (seen.alerted[key]) return false; seen.alerted[key] = true; return true; })
  .map((a) => ({ json: a }));`;

const ntfyBody = (topic, title, message, priority) =>
  `={{ JSON.stringify({ topic: ${JSON.stringify(topic)}, title: ${title}, message: ${message}, priority: ${priority} }) }}`;

const settings = () => ({ executionOrder: 'v1', timezone: 'America/Los_Angeles', errorWorkflow: ERROR_WORKFLOW_ID, saveManualExecutions: true, saveDataErrorExecution: 'all', saveDataSuccessExecution: 'all' });

/** A test copy is reachable by URL, so it must demand a header only the person running the test has. */
function testWebhook(g, webhookPath, webhookAuth) {
  if (!webhookPath || !webhookAuth?.id) throw new Error('a test copy needs a webhook path and a header-auth credential');
  return g.node('Test webhook', 'webhook', 2,
    { httpMethod: 'POST', path: webhookPath, authentication: 'headerAuth', responseMode: 'lastNode', options: {} },
    { webhookId: webhookPath, credentials: { httpHeaderAuth: webhookAuth } });
}

/**
 * @param {object} [opts]
 * @param {'live'|'decide'|'prepare'} [opts.mode] `decide` and `prepare` are throwaway test copies
 *   behind an authenticated webhook. `decide` has no listmonk write node at all. `prepare` takes
 *   nothing from the caller: it drafts to the TEST list only and has no start node.
 * @param {string} [opts.testName] name of the list and draft a `prepare` copy makes.
 */
export function buildSendWorkflow({
  credentials = DEFAULT_CREDENTIALS, mode = 'live', webhookPath = '', webhookAuth = null, pageSize = 200,
  alertTopic = TOPIC_PLACEHOLDER, testName = TEST_DRAFT_NAME,
} = {}) {
  const g = graph();
  const { http, code, when, twentyPages } = helpers(g, credentials);
  const trigger = mode === 'live'
    ? g.node('Tue-Thu hourly slots', 'scheduleTrigger', 1.2, { rule: { interval: [{ field: 'cronExpression', expression: '0 8,9,10,11 * * 2-4' }] } })
    : testWebhook(g, webhookPath, webhookAuth);

  let decide;
  if (mode === 'prepare') {
    const members = http('TEST list members', { url: `${LISTMONK}/api/subscribers?per_page=all&list_id=${TEST_LIST_ID}`, who: 'listmonk' });
    decide = code('Decide', `const batchIds = $('TEST list members').first().json.data.results
  .filter((s) => (s.lists || []).some((l) => l.id === ${TEST_LIST_ID}))
  .map((s) => s.id);
const name = ${JSON.stringify(testName)};
const campaign = { name, subject: 'TEST draft (not a send)', body: 'TEST {{ UnsubscribeURL }} East Wenatchee', from_email: 'Jake Rivers <jake@gokonative.com>', content_type: 'plain', template_id: 1, messenger: 'email', headers: [], type: 'regular', tags: ['kon-cadence'] };
return [{ json: { action: 'send', alerts: [], optOutIds: [], batchIds, name, campaign } }];`);
    g.chain(trigger, members, decide);
  } else {
    const inject = code('Inject', mode === 'live'
      ? 'return [{ json: {} }];'
      : "return [{ json: $('Test webhook').first().json.body.inject || {} }];");
    const lists = http('Lists', { url: `${LISTMONK}/api/lists?per_page=all`, who: 'listmonk' });
    const subscribers = http('Subscribers', { url: `${LISTMONK}/api/subscribers?per_page=all`, who: 'listmonk' });
    const campaigns = http('Campaigns', { url: `${LISTMONK}/api/campaigns?per_page=all&no_body=true`, who: 'listmonk' });
    const bounces = http('Bounces', { url: `${LISTMONK}/api/${BOUNCES_QUERY}`, who: 'listmonk' });
    const master = http('Master campaign', {
      url: `=${LISTMONK}/api/campaigns/{{ ($('Campaigns').first().json.data.results || []).find((c) => c.status === 'draft' && (c.tags || []).includes('cadence-master'))?.id || 0 }}`,
      who: 'listmonk',
    });
    g.nodes.at(-1).onError = 'continueRegularOutput';
    const people = twentyPages('Twenty opt-outs', 'people', peopleQuery(pageSize));
    const notes = twentyPages('Twenty bulk suppression notes', 'notes', NOTES_QUERY);
    decide = code('Decide', `${library()}
const first = (name) => $(name).first().json;
const all = (name) => $(name).all().map((item) => item.json);
return [{ json: decideSend({
  now: new Date().toISOString(),
  lists: first('Lists'), subscribers: first('Subscribers'), campaigns: first('Campaigns'), bounces: first('Bounces'),
  master: first('Master campaign'), twentyPeople: all('Twenty opt-outs'), twentyNotes: all('Twenty bulk suppression notes'),
  inject: first('Inject'),
}) }];`);
    g.chain(trigger, inject, lists, subscribers, campaigns, bounces, master, people, notes, decide);
  }

  const alerts = code('New alerts', ALERT_CODE);
  const raise = http('Raise exception', {
    method: 'POST',
    url: 'https://ntfy.sh/',
    body: mode === 'live'
      ? ntfyBody(alertTopic, '$json.title', '$json.message', 4)
      : ntfyBody(alertTopic, "'TEST (simulated) ' + $json.title", '$json.message', 2),
  });
  // One notice per alert item.
  delete g.nodes.at(-1).executeOnce;
  // n8n runs the higher branch first, so the alert is out before anything else happens.
  for (const node of g.nodes.slice(-2)) node.position[1] = 100;
  g.chain(decide, alerts, raise);

  if (mode !== 'decide') {
    const hasOptOuts = when('Opt-outs to copy?', "={{ $('Decide').first().json.optOutIds.length > 0 }}");
    const unsubscribe = http('Copy opt-outs to List 3', {
      method: 'PUT', url: `${LISTMONK}/api/subscribers/lists`, who: 'listmonk',
      body: "={{ JSON.stringify({ ids: $('Decide').first().json.optOutIds, action: 'unsubscribe', target_list_ids: [3] }) }}",
    });
    const send = when('Send this slot?', "={{ $('Decide').first().json.action === 'send' }}");
    const createList = http('Create batch list', {
      method: 'POST', url: `${LISTMONK}/api/lists`, who: 'listmonk',
      body: "={{ JSON.stringify({ name: $('Decide').first().json.name, type: 'private', optin: 'single', tags: ['kon-cadence'] }) }}",
    });
    const addMembers = http('Add batch members', {
      method: 'PUT', url: `${LISTMONK}/api/subscribers/lists`, who: 'listmonk',
      body: "={{ JSON.stringify({ ids: $('Decide').first().json.batchIds, action: 'add', target_list_ids: [$('Create batch list').first().json.data.id], status: 'confirmed' }) }}",
    });
    const readBack = http('Read back batch', {
      url: `=${LISTMONK}/api/subscribers?per_page=all&list_id={{ $('Create batch list').first().json.data.id }}`, who: 'listmonk',
    });
    // The same people, and no one else: a partial read-back reports a total larger than its rows.
    const got = "$('Read back batch').first().json.data";
    const want = "$('Decide').first().json.batchIds";
    const matches = when('Batch matches?', `={{ ${got}.total === ${want}.length && ${got}.results.length === ${want}.length && JSON.stringify(${got}.results.map((s) => s.id).sort((a, b) => a - b)) === JSON.stringify([...${want}].sort((a, b) => a - b)) }}`);
    const createCampaign = http('Create campaign', {
      method: 'POST', url: `${LISTMONK}/api/campaigns`, who: 'listmonk',
      body: "={{ JSON.stringify({ ...$('Decide').first().json.campaign, lists: [$('Create batch list').first().json.data.id] }) }}",
    });
    const mismatch = g.node('Stop: batch mismatch', 'stopAndError', 1, { errorMessage: 'Konative cadence: the batch list does not match the selected batch. Nothing was sent.' });
    g.link(decide, hasOptOuts);
    g.link(hasOptOuts, unsubscribe, 0);
    g.link(hasOptOuts, send, 1);
    g.link(unsubscribe, send);
    g.chain(send, createList, addMembers, readBack, matches, createCampaign);
    g.link(matches, mismatch, 1);
    if (mode === 'live') {
      const start = http('Start campaign', {
        method: 'PUT', url: `=${LISTMONK}/api/campaigns/{{ $('Create campaign').first().json.data.id }}/status`, who: 'listmonk',
        body: '={{ JSON.stringify({ status: \'running\' }) }}',
      });
      g.link(createCampaign, start);
    } else {
      const report = code('Report', "return [{ json: { listId: $('Create batch list').first().json.data.id, campaignId: $('Create campaign').first().json.data.id, members: $('Read back batch').first().json.data.results.length, status: $('Create campaign').first().json.data.status } }];");
      g.link(createCampaign, report);
    }
  } else {
    const report = code('Report', "const d = $('Decide').first().json;\nconst { batchIds, optOutIds, campaign, ...rest } = d;\nreturn [{ json: { ...rest, batchSize: batchIds.length, optOutsToCopy: optOutIds.length, twentyOptOutPages: $('Twenty opt-outs').all().length, exceptionSent: $('Raise exception').isExecuted ? $('Raise exception').all().map((i) => i.json.id) : [] } }];");
    // After the alert branch, so the report can show what was raised.
    g.link(raise, report);
    g.link(decide, report);
  }
  return { name: mode === 'live' ? SEND_NAME : `TEMP KON-64 send test (${mode})`, nodes: g.nodes, connections: g.connections, settings: settings() };
}

export function buildPulseWorkflow({
  credentials = DEFAULT_CREDENTIALS, mode = 'live', webhookPath = '', webhookAuth = null, alertTopic = TOPIC_PLACEHOLDER,
} = {}) {
  const g = graph();
  const { http, code, when } = helpers(g, credentials);
  const trigger = mode === 'live'
    ? g.node('Every morning 07:00', 'scheduleTrigger', 1.2, { rule: { interval: [{ field: 'cronExpression', expression: '0 7 * * *' }] } })
    : testWebhook(g, webhookPath, webhookAuth);
  const chain = [trigger];
  chain.push(http('Campaigns', { url: `${LISTMONK}/api/campaigns?per_page=all&no_body=true`, who: 'listmonk' }));
  chain.push(http('Bounces', { url: `${LISTMONK}/api/${BOUNCES_QUERY}`, who: 'listmonk' }));
  chain.push(http('Subscribers', { url: `${LISTMONK}/api/subscribers?per_page=all`, who: 'listmonk' }));
  chain.push(http('Replies in Twenty', {
    method: 'POST', url: TWENTY, who: 'twenty',
    body: `={{ JSON.stringify({ query: 'query($since: DateTime) { notes(first: 1, filter: { and: [ { title: { ilike: "%Konative Reply%" } }, { createdAt: { gte: $since } } ] }) { totalCount } }', variables: { since: new Date(Date.now() - 86400000).toISOString() } }) }}`,
  }));
  chain.push(http('Reply capture ever', {
    method: 'POST', url: TWENTY, who: 'twenty',
    body: `={{ JSON.stringify({ query: '{ notes(first: 1, filter: { title: { ilike: "[lm:%] Konative Reply%" } }) { totalCount } }' }) }}`,
  }));
  const kitConnected = Boolean(credentials.kit);
  let kitGate = null;
  let kitSignups = null;
  if (kitConnected) {
    chain.push(http('Kit account', { url: `${KIT}/account`, who: 'kit' }));
    g.nodes.at(-1).onError = 'continueRegularOutput';
    // Read no subscriber until the key is shown to be the Konative account's.
    kitGate = when('Konative Kit account?', `={{ $json.account?.primary_email_address === '${KIT_ACCOUNT_EMAIL}' }}`);
    kitSignups = http('Kit signups', {
      // Kit takes a date, not a time; buildPulse applies the exact 24 hours.
      url: `=${KIT}/subscribers?status=all&per_page=1000&sort_field=created_at&sort_order=desc&created_after={{ new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10) }}`,
      who: 'kit',
    });
    g.nodes.at(-1).onError = 'continueRegularOutput';
  }
  const build = code('Build pulse', `${library()}
const first = (name) => $(name).first().json;
return [{ json: buildPulse({
  now: new Date().toISOString(), campaigns: first('Campaigns'), bounces: first('Bounces'), subscribers: first('Subscribers'),
  replyNotes: first('Replies in Twenty'), captureNotes: first('Reply capture ever'), kitConnected: ${kitConnected},
  ${kitConnected ? "kitAccount: first('Kit account'), kitSignups: $('Kit signups').isExecuted ? first('Kit signups') : null," : ''}
}) }];`);
  g.chain(...chain);
  if (kitGate) {
    g.link(chain.at(-1), kitGate);
    g.link(kitGate, kitSignups, 0);
    g.link(kitGate, build, 1);
    g.link(kitSignups, build);
  } else {
    g.link(chain.at(-1), build);
  }
  if (mode === 'live') {
    const notify = when('Anything to report?', '={{ $json.notify }}');
    const send = http('Send pulse', { method: 'POST', url: 'https://ntfy.sh/', body: ntfyBody(alertTopic, '$json.title', '$json.message', '$json.priority') });
    g.chain(build, notify, send);
  }
  return { name: mode === 'live' ? PULSE_NAME : 'TEMP KON-64 pulse test', nodes: g.nodes, connections: g.connections, settings: settings() };
}

export const FILES = {
  'konative-daily-send.workflow.json': () => ({ ...buildSendWorkflow(), active: false }),
  'konative-morning-pulse.workflow.json': () => ({ ...buildPulseWorkflow(), active: false }),
};

export const render = (workflow) => `${JSON.stringify(workflow, null, 2)}\n`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [name, build] of Object.entries(FILES)) writeFileSync(resolve(OUTPUT_DIR, name), render(build()));
  console.log(`wrote ${Object.keys(FILES).join(', ')}`);
}
