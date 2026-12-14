import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertProductionAccessRecorded,
  loadGokonativeSesSendingConfig,
} from './gokonative-ses-sending-config.mjs';

test('committed config records SES production access submission', () => {
  const config = loadGokonativeSesSendingConfig();
  assert.doesNotThrow(() => assertProductionAccessRecorded(config));
});

test('assertProductionAccessRecorded rejects unknown status', () => {
  assert.throws(
    () =>
      assertProductionAccessRecorded({
        sesProductionAccess: { status: 'unknown', caseId: 'x' },
      }),
    /submitted.*granted/,
  );
});

test('assertProductionAccessRecorded rejects empty caseId', () => {
  assert.throws(
    () =>
      assertProductionAccessRecorded({
        sesProductionAccess: { status: 'submitted', caseId: '  ' },
      }),
    /caseId/,
  );
});