import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertKon53SendingContract,
  assertProductionAccessRecorded,
  buildSesTestEvent,
  loadGokonativeSesSendingConfig,
} from './gokonative-ses-sending-config.mjs';

const clone = () => structuredClone(loadGokonativeSesSendingConfig());

test('committed config records SES as production-granted in us-east-2', () => {
  const config = loadGokonativeSesSendingConfig();
  assert.doesNotThrow(() => assertProductionAccessRecorded(config));
  assert.equal(config.sesProductionAccess.status, 'granted');
  assert.equal(config.sesRegion, 'us-east-2');
});

test('committed config satisfies the KON-53 sending contract', () => {
  assert.doesNotThrow(() => assertKon53SendingContract(loadGokonativeSesSendingConfig()));
});

test('contract rejects wrong region, sender, host and SMTP endpoint', () => {
  const mutations = [
    [(c) => (c.sesRegion = 'us-east-1'), /us-east-2/],
    [(c) => (c.listmonk.fromAddress = 'Konative <dispatch@gokonative.com>'), /Jake Rivers/],
    [(c) => (c.listmonk.host = 'contabo-estate'), /ventures/],
    [(c) => (c.listmonk.smtp.host = 'email-smtp.us-east-1.amazonaws.com'), /us-east-2/],
    [(c) => (c.listmonk.smtp.soleEnabledServer = false), /sole/],
  ];
  for (const [mutate, re] of mutations) {
    const c = clone();
    mutate(c);
    assert.throws(() => assertKon53SendingContract(c), re);
  }
});

test('contract requires SNS bounce/complaint/delivery events into Listmonk', () => {
  for (const t of ['BOUNCE', 'COMPLAINT', 'DELIVERY']) {
    const c = clone();
    c.listmonk.sesEvents.eventTypes = c.listmonk.sesEvents.eventTypes.filter((x) => x !== t);
    assert.throws(() => assertKon53SendingContract(c), new RegExp(t));
  }
  const c = clone();
  c.listmonk.sesEvents.listmonkWebhookPath = '/webhooks/bounce';
  assert.throws(() => assertKon53SendingContract(c), /webhooks\/service\/ses/);
});

test('contract keeps the estate hostname as redirect/proxy, never the new public URL', () => {
  let c = clone();
  c.listmonk.estateRedirect.hostname = 'other.example.com';
  assert.throws(() => assertKon53SendingContract(c), /estateRedirect/);
  c = clone();
  c.listmonk.publicUrl = 'https://listmonk.tolowastudio.com';
  assert.throws(() => assertKon53SendingContract(c), /ventures URL/);
  c = clone();
  c.listmonk.migrationStatus = 'cutover_complete';
  assert.throws(() => assertKon53SendingContract(c), /https publicUrl/);
  c.listmonk.publicUrl = 'https://listmonk.example-ventures.test';
  assert.doesNotThrow(() => assertKon53SendingContract(c));
});

test('SES test events carry the right type and recipient', () => {
  for (const [type, key] of [['BOUNCE', 'bounce'], ['COMPLAINT', 'complaint'], ['DELIVERY', 'delivery']]) {
    const ev = buildSesTestEvent(type, 'jeramey@example.com');
    assert.equal(ev.Type, 'Notification');
    const msg = JSON.parse(ev.Message);
    assert.ok(msg[key], `${type} payload has ${key}`);
    assert.deepEqual(msg.mail.destination, ['jeramey@example.com']);
  }
  assert.throws(() => buildSesTestEvent('OPEN', 'a@b.c'), /unsupported/);
});

test('assertProductionAccessRecorded rejects unknown status and empty caseId when submitted', () => {
  assert.throws(() => assertProductionAccessRecorded({ sesProductionAccess: { status: 'unknown' } }), /granted/);
  assert.throws(
    () => assertProductionAccessRecorded({ sesProductionAccess: { status: 'submitted', caseId: '  ' } }),
    /caseId/,
  );
});
