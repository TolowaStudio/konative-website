import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  JULY_2026_BULK_NOTE_TITLE,
  applyPlan,
  assertInputOutsideRepo,
  assertOutputOutsideRepo,
  assertStatusEnum,
  assertSuppressionSchema,
  fetchGraphql,
  peopleFilterForEmails,
  planSuppression,
  restoreUndo,
  validateRecords,
} from './konative-twenty-suppression-sync.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');
const checkerSource = readFileSync(resolve(repoRoot, 'web/src/lib/outreach/suppression.ts'), 'utf8');

function person(id, email, extra = {}) {
  return {
    id,
    emails: { primaryEmail: email, additionalEmails: [] },
    doNotContact: false,
    mailable: true,
    outreachStatus: 'NOT_CONTACTED',
    ...extra,
  };
}

test('july bulk is a note the shared checker reads, not a retired status', () => {
  const records = validateRecords({
    records: [{ email: 'Bulk@Example.com', kind: 'july-2026-bulk', source: 'tol-3553' }],
  });
  const { planned } = planSuppression(records, new Map(), new Set());
  const note = planned.find((item) => item.op === 'create-note');
  const created = planned.find((item) => item.op === 'create-person');
  assert.equal(note.title, JULY_2026_BULK_NOTE_TITLE);
  assert.equal(created.next.outreachStatus, undefined);
  assert.equal(created.next.doNotContact, undefined);
  assert.equal(created.next.mailable, undefined);
  const serialized = JSON.stringify(planned);
  assert.equal(serialized.includes('BOUNCED'), false);
  assert.equal(serialized.includes('"DNC"'), false);
  assert.match(checkerSource, new RegExp(JULY_2026_BULK_NOTE_TITLE));
  assert.match(checkerSource, /doNotContact: \{ eq: true \}/);
  assert.match(checkerSource, /mailable: \{ eq: false \}/);
  assert.match(checkerSource, /OPTED_OUT/);
  assert.doesNotMatch(checkerSource, /in: \[.*\bBOUNCED\b/);
  assert.doesNotMatch(checkerSource, /in: \[.*\bDNC\b/);
});

test('opt-out, bounce, and do-not-contact use live person fields', () => {
  const records = validateRecords({
    records: [
      { email: 'opt@example.com', kind: 'opt-out', source: 'ghost' },
      { email: 'bounce@example.com', kind: 'bounce', source: 'mailgun' },
      { email: 'dnc@example.com', kind: 'do-not-contact', source: 'manual' },
    ],
  });
  const people = new Map([
    ['bounce@example.com', person('p-bounce', 'bounce@example.com')],
    ['dnc@example.com', person('p-dnc', 'dnc@example.com', { doNotContact: true })],
  ]);
  const { planned, skipped } = planSuppression(records, people, new Set());
  const opt = planned.find((item) => item.email === 'opt@example.com');
  const bounce = planned.find((item) => item.email === 'bounce@example.com');
  assert.equal(opt.op, 'create-person');
  assert.equal(opt.next.outreachStatus, 'OPTED_OUT');
  assert.equal(opt.next.doNotContact, true);
  assert.equal(bounce.op, 'update-person');
  assert.deepEqual(bounce.next, { mailable: false });
  assert.equal(bounce.prior.mailable, true);
  assert.equal(planned.some((item) => item.email === 'dnc@example.com' && item.op === 'update-person'), false);
  assert.equal(skipped.some((item) => item.email === 'dnc@example.com' && item.reason === 'already-set'), true);
  assert.equal(JSON.stringify(planned).includes('BOUNCED'), false);
});

test('a july note is skipped when that person is already marked', () => {
  const records = validateRecords({
    records: [{ email: 'bulk@example.com', kind: 'july-2026-bulk', source: 'tol-3553' }],
  });
  const people = new Map([['bulk@example.com', person('p1', 'bulk@example.com')]]);
  const { planned, skipped } = planSuppression(records, people, new Set(['p1']));
  assert.equal(planned.length, 0);
  assert.equal(skipped[0].reason, 'note-exists');
});

test('apply writes the july note and refuses a retired status', async () => {
  const records = validateRecords({
    records: [{ email: 'k09-july-bulk-test@example.com', kind: 'july-2026-bulk', source: 'tol-3553' }],
  });
  const { planned } = planSuppression(records, new Map(), new Set());
  const calls = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const query = body.query;
    if (query.includes('createPerson')) {
      return json({ data: { createPerson: { id: 'person-1' } } });
    }
    if (query.includes('createNoteTarget')) {
      assert.equal(body.variables.data.targetPersonId, 'person-1');
      assert.equal(body.variables.data.noteId, 'note-1');
      return json({ data: { createNoteTarget: { id: 'target-1' } } });
    }
    if (query.includes('createNote')) {
      assert.equal(body.variables.data.title, JULY_2026_BULK_NOTE_TITLE);
      assert.equal(JSON.stringify(body.variables).includes('BOUNCED'), false);
      return json({ data: { createNote: { id: 'note-1' } } });
    }
    throw new Error(`unexpected query ${query}`);
  };
  const applied = await applyPlan(
    { TWENTY_API_URL: 'https://crm.example', TWENTY_API_TOKEN: 't' },
    planned,
    fetchImpl,
  );
  assert.deepEqual(applied.map((item) => item.op), ['create-person', 'create-note']);
  assert.equal(calls.some((call) => JSON.stringify(call.variables?.data ?? {}).includes('DNC')), false);
});

test('apply refuses to send BOUNCED even if a plan is tampered', async () => {
  const fetchImpl = async () => {
    throw new Error('mutation should not run');
  };
  await assert.rejects(
    () => applyPlan(
      { TWENTY_API_URL: 'https://crm.example', TWENTY_API_TOKEN: 't' },
      [{ op: 'update-person', id: 'p', email: 'a@b.com', next: { outreachStatus: 'BOUNCED' }, prior: {} }],
      fetchImpl,
    ),
    /retired outreachStatus BOUNCED/,
  );
});

test('undo deletes notes before it deletes created people', async () => {
  const ops = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    ops.push(body.query.includes('deleteNote') ? 'deleteNote' : body.query.includes('deletePerson') ? 'deletePerson' : 'updatePerson');
    return json({ data: { deleteNote: { id: 'n' }, deletePerson: { id: 'p' }, updatePerson: { id: 'p' } } });
  };
  await restoreUndo(
    { TWENTY_API_URL: 'https://crm.example', TWENTY_API_TOKEN: 't' },
    {
      actions: [
        { op: 'create-person', id: 'p', email: 'a@example.com' },
        { op: 'create-note', id: 'n', email: 'a@example.com' },
      ],
    },
    fetchImpl,
  );
  assert.deepEqual(ops, ['deleteNote', 'deletePerson']);
});

test('schema gate requires the live fields and OPTED_OUT', () => {
  const schema = {
    update: { inputFields: ['doNotContact', 'mailable', 'outreachStatus'].map((name) => ({ name, type: { kind: 'ENUM', name: 'PersonOutreachStatusEnum' } })) },
    create: { inputFields: ['doNotContact', 'mailable', 'outreachStatus', 'emails', 'name'].map((name) => ({ name })) },
    noteCreate: { inputFields: [{ name: 'title' }, { name: 'bodyV2' }] },
    noteTargetCreate: { inputFields: [{ name: 'noteId' }, { name: 'targetPersonId' }] },
    mutation: { fields: ['createPerson', 'updatePerson', 'deletePerson', 'createNote', 'deleteNote', 'createNoteTarget'].map((name) => ({ name })) },
  };
  assert.equal(assertSuppressionSchema(schema).outreachStatusTypeName, 'PersonOutreachStatusEnum');
  assertStatusEnum({ kind: 'ENUM', name: 'PersonOutreachStatusEnum', enumValues: [{ name: 'OPTED_OUT' }, { name: 'NOT_CONTACTED' }] });
  assert.throws(
    () => assertStatusEnum({ kind: 'ENUM', name: 'PersonOutreachStatusEnum', enumValues: [{ name: 'DNC' }, { name: 'BOUNCED' }] }),
    /OPTED_OUT/,
  );
});

test('suppression exports and undo files stay outside the repo', () => {
  assert.throws(() => assertInputOutsideRepo(resolve(repoRoot, 'records.json'), repoRoot), /inside the Git repository/);
  assert.throws(() => assertOutputOutsideRepo(resolve(repoRoot, 'undo'), repoRoot), /inside the Git repository/);
  assert.equal(
    assertOutputOutsideRepo('/tmp/konative-k09-undo', repoRoot),
    resolve('/tmp/konative-k09-undo'),
  );
});

test('an empty gateway error names the HTTP status', async () => {
  await assert.rejects(
    () => fetchGraphql('https://crm.example', 't', '{ __typename }', {}, async () => ({
      ok: false,
      status: 502,
      json: async () => { throw new Error('empty'); },
    })),
    /suppression-source-http-502/,
  );
});

test('lookup matches primary email and does not scan the workspace', () => {
  assert.deepEqual(peopleFilterForEmails(['A@Example.com', 'a@example.com']), {
    or: [{ emails: { primaryEmail: { eq: 'a@example.com' } } }],
  });
});

test('invalid kinds are rejected before any write is planned', () => {
  assert.throws(
    () => validateRecords({ records: [{ email: 'a@b.com', kind: 'BOUNCED', source: 'mailgun' }] }),
    /Invalid kind/,
  );
  assert.throws(() => validateRecords({ records: [] }), /empty/);
});

test('tribal live send calls the shared check before Resend', () => {
  const src = readFileSync(resolve(repoRoot, 'web/scripts/tribal-outreach-send.ts'), 'utf8');
  const check = src.indexOf('await assertNotSuppressed(');
  const send = src.lastIndexOf('await sendResendEmail(');
  assert.ok(check > 0, 'tribal send must call assertNotSuppressed');
  assert.ok(send > check, 'suppression check must run before Resend');
  assert.match(src, /ALLOW_TRIBAL_OUTREACH_LIVE === 'true'/);
});

function source(relativePath) {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8');
}

test('K-10, K-11, and K-12 call the shared check and stay off', () => {
  const autoReply = source('web/src/lib/forms/autoReply.ts');
  const contact = source('web/src/app/(frontend)/api/contact/route.ts');
  const newsletterCheck = source('web/src/lib/newsletter/suppression.ts');
  const newsletterRoute = source('web/src/app/(frontend)/api/newsletter/subscribe/route.ts');
  const mailgun = source('web/src/lib/outreach/mailgun.ts');
  const dispatch = source('web/src/lib/outreach/campaign/dispatchBatchMailgun.ts');
  const ntia = source('web/scripts/ntia-outreach-send.ts');

  assert.ok(autoReply.indexOf('await assertNotSuppressed(') > 0);
  const evaluateAt = autoReply.indexOf('export async function evaluateInquiryAutoReply');
  assert.match(autoReply.slice(evaluateAt, evaluateAt + 700), /suppressionFromSharedCheck/);
  assert.match(autoReply, /INQUIRY_AUTO_REPLY_ENABLED \?\? ""\)\.trim\(\)\.toLowerCase\(\) === "true"/);
  assert.match(contact, /evaluateInquiryAutoReply\(/);
  assert.doesNotMatch(contact, /api\.mailgun\.net/);

  assert.ok(newsletterCheck.indexOf('await assertNotSuppressed(') > 0);
  const confirm = newsletterRoute.indexOf('await checkTwentySuppression(');
  const magicLink = newsletterRoute.indexOf('/members/api/send-magic-link/');
  assert.ok(confirm > 0 && magicLink > confirm);

  const mailgunCheck = mailgun.indexOf('await assertNotSuppressed(');
  const mailgunFetch = mailgun.indexOf('await fetch(');
  assert.ok(mailgunCheck > 0 && mailgunFetch > mailgunCheck);
  assert.match(dispatch, /sendOutreachEmail\(/);
  assert.doesNotMatch(dispatch, /api\.mailgun\.net/);

  const ntiaCheck = ntia.indexOf('await assertNotSuppressed(');
  const ntiaSend = ntia.indexOf('return send(');
  assert.ok(ntiaCheck > 0 && ntiaSend > ntiaCheck);
  assert.match(ntia, /KONATIVE_CAMPAIGN_SEND_ENABLED \?\? ""\)\.trim\(\)\.toLowerCase\(\) === "true"/);
});


function json(body) {
  return { ok: true, status: 200, json: async () => body };
}
