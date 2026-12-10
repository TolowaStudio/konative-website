import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ALLOWED_MARKS,
  planUpdates,
  validateInput,
} from './konative-twenty-suppression-sync.mjs';

test('validateInput normalizes marks and rejects bad rows', () => {
  const rows = validateInput({
    records: [
      { email: 'A@B.COM', mark: 'opted_out', source: 'ghost' },
      { email: 'c@d.com', mark: 'BOUNCED', source: 'tol-3553' },
    ],
  });
  assert.equal(rows[0].email, 'a@b.com');
  assert.equal(rows[0].mark, 'OPTED_OUT');
  assert.throws(() => validateInput({ records: [{ email: 'x', mark: 'NOPE' }] }));
});

test('planUpdates skips people already marked and records missing emails', () => {
  const people = new Map([
    ['a@b.com', { id: '1', doNotContact: false, outreachStatus: 'APPROVED' }],
    ['c@d.com', { id: '2', doNotContact: true, outreachStatus: 'BOUNCED' }],
  ]);
  const { planned, missing } = planUpdates(
    [
      { email: 'a@b.com', mark: 'DNC', source: 'manual' },
      { email: 'c@d.com', mark: 'BOUNCED', source: 'mailgun' },
      { email: 'missing@x.com', mark: 'DNC', source: 'tol-3553' },
    ],
    people,
  );
  assert.equal(planned.length, 1);
  assert.equal(planned[0].id, '1');
  assert.equal(planned[0].next.outreachStatus, 'DNC');
  assert.deepEqual(missing, ['missing@x.com']);
  assert.ok(ALLOWED_MARKS.includes('DNC'));
});