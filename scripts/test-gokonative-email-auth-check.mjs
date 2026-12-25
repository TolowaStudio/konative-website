import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildSenders,
  checkGokonativeAuth,
  exitCode,
  render,
  systemLookup,
} from './gokonative-email-auth-check.mjs';

const DOMAIN = 'gokonative.com';
const MAIL = `mail.${DOMAIN}`;
const TOKENS = ['tokaaa', 'tokbbb', 'tokccc'];

const baseConfig = () => ({
  domain: DOMAIN,
  sesRegion: 'us-east-2',
  easyDkimTokens: [...TOKENS],
  mailFromSubdomain: 'mail',
});

const healthyZone = () => {
  const zone = {
    [`TXT ${DOMAIN}`]: [
      'MS=ms97810014',
      'v=spf1 include:amazonses.com include:spf.protection.outlook.com ~all',
    ],
    [`TXT ${MAIL}`]: ['v=spf1 include:amazonses.com ~all'],
    [`TXT _dmarc.${DOMAIN}`]: ['v=DMARC1; p=none; rua=mailto:dmarc@example.test'],
    [`TXT selector1._domainkey.${DOMAIN}`]: ['k=rsa; p=MIGfMA0GCSq'],
    [`TXT selector2._domainkey.${DOMAIN}`]: ['k=rsa; p=MIGfMA0GCSq'],
  };
  for (const token of TOKENS) {
    zone[`CNAME ${token}._domainkey.${DOMAIN}`] = [`${token}.dkim.amazonses.com.`];
  }
  return zone;
};

const run = (zone, config = baseConfig()) =>
  checkGokonativeAuth(async (host, type) => zone[`${type} ${host}`] ?? [], config);

test('empty easyDkimTokens blocks Listmonk while other DNS can be fine', async () => {
  const config = { ...baseConfig(), easyDkimTokens: [] };
  const result = await run(healthyZone(), config);
  const listmonk = result.senders.find((s) => s.name.startsWith('Listmonk'));
  assert.equal(listmonk?.ready, false);
  assert.equal(result.ready, false);
  assert.equal(exitCode(result), 3);
});

test('three SES Easy DKIM CNAMEs plus SPF and DMARC yields ready', async () => {
  const result = await run(healthyZone());
  assert.equal(result.ready, true);
  assert.equal(result.dmarc.policy, 'none');
  assert.equal(exitCode(result), 0);
});

test('wrong SES DKIM CNAME target fails Listmonk', async () => {
  const zone = healthyZone();
  zone[`CNAME ${TOKENS[0]}._domainkey.${DOMAIN}`] = ['someoneelse.dkim.amazonses.com.'];
  const result = await run(zone);
  assert.equal(result.ready, false);
  assert.equal(result.senders.find((s) => s.name.startsWith('Listmonk'))?.ready, false);
  assert.equal(exitCode(result), 1);
});

test('empty easyDkimTokens plus SPF gap exits 1 not 3', async () => {
  const config = { ...baseConfig(), easyDkimTokens: [] };
  const zone = healthyZone();
  zone[`TXT ${DOMAIN}`] = ['v=spf1 include:spf.protection.outlook.com ~all'];
  const result = await run(zone, config);
  assert.equal(exitCode(result), 1);
  assert.equal(result.dnsReady, false);
});

test('missing SES DKIM CNAME fails only Listmonk', async () => {
  const zone = healthyZone();
  delete zone[`CNAME ${TOKENS[0]}._domainkey.${DOMAIN}`];
  const result = await run(zone);
  assert.equal(result.ready, false);
  assert.equal(result.senders.find((s) => s.name.startsWith('Listmonk'))?.ready, false);
  assert.equal(result.senders.find((s) => s.name.startsWith('Microsoft'))?.ready, true);
  assert.equal(exitCode(result), 1);
});

test('buildSenders requires exactly three tokens', () => {
  const blocked = buildSenders({ ...baseConfig(), easyDkimTokens: ['one'] });
  assert.match(blocked[1].blocker, /exactly 3 tokens/);
  const ok = buildSenders(baseConfig());
  assert.equal(ok[1].blocker, null);
  assert.deepEqual(ok[1].sesEasyDkim, TOKENS);
});

test('render reports DMARC missing', async () => {
  const zone = healthyZone();
  delete zone[`TXT _dmarc.${DOMAIN}`];
  const out = render(await run(zone));
  assert.match(out, /DMARC {6}MISSING/);
});

test('lookup errors throw instead of reading as no record', async () => {
  const failing = (code) => ({ resolve: async () => { throw Object.assign(new Error(code), { code }); } });
  assert.deepEqual(await systemLookup(failing('ENODATA'))('x.test', 'TXT'), []);
  await assert.rejects(systemLookup(failing('ESERVFAIL'))('x.test', 'TXT'), /ESERVFAIL/);
});