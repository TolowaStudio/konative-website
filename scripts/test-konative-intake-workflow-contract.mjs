#!/usr/bin/env node
/**
 * KON-10: executes the checked-in n8n export's Code nodes against sample envelopes
 * (mocked Twenty GraphQL) and asserts stage, lane, source and attribution.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const workflow = JSON.parse(
  readFileSync(join(root, "docs/operations/n8n/konative-twenty-intake.workflow.json"), "utf8"),
);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

function nodeCode(name) {
  const code = workflow.nodes.find((n) => n.name === name)?.parameters?.jsCode;
  assert.ok(code, `${name} node missing`);
  return code;
}

async function runNode(name, input, env, fetchImpl) {
  const fn = new AsyncFunction("$input", "$env", "fetch", nodeCode(name));
  return fn({ first: () => ({ json: input }) }, env, fetchImpl);
}

const TOKEN = randomUUID();
function normalize(envelope) {
  return runNode(
    "Validate + Normalize",
    { headers: { authorization: `Bearer ${TOKEN}` }, body: envelope },
    { KONATIVE_INTAKE_TOKEN: TOKEN },
  ).then((out) => out[0].json);
}

/** Mock Twenty: records createOpportunity input; every lookup returns "not found". */
function mockTwenty() {
  const calls = { opportunity: null };
  const fetchImpl = async (_url, init) => {
    const { query, variables } = JSON.parse(init.body);
    let data = {};
    if (query.includes("createCompany")) data = { createCompany: { id: "co1", name: "x" } };
    else if (query.includes("createPerson")) data = { createPerson: { id: "pe1" } };
    else if (query.includes("createOpportunity")) {
      calls.opportunity = variables.input;
      data = { createOpportunity: { id: "op1", name: variables.input.name, stage: variables.input.stage } };
    } else if (query.includes("createTask")) data = { createTask: { id: "ta1", title: "t" } };
    else if (query.includes("companies")) data = { companies: { edges: [] } };
    else if (query.includes("people")) data = { people: { edges: [] } };
    else if (query.includes("opportunities")) data = { opportunities: { edges: [] } };
    return { ok: true, status: 200, json: async () => ({ data }) };
  };
  return { calls, fetchImpl };
}

async function run(envelope) {
  const normalized = await normalize(envelope);
  const { calls, fetchImpl } = mockTwenty();
  const out = await runNode(
    "Upsert Twenty Records",
    normalized,
    { TWENTY_API_TOKEN: "x", TWENTY_API_URL: "https://twenty.test" },
    fetchImpl,
  );
  return { normalized, result: out[0].json, opportunity: calls.opportunity };
}

const base = {
  source: "konative.com",
  sanityDocumentId: "doc-1",
  submittedAt: "2026-12-15T00:00:00.000Z",
  data: { email: "kon10-test@tolowa.studio", name: "KON-10 TEST", organization: "KON-10 TEST Co" },
  attribution: { utm_source: "konative.com", utm_campaign: "kon10-smoke" },
};

// Form -> stage NEW, source konative.com, attribution in notes.
{
  const { result, opportunity } = await run({ ...base, schemaType: "contactSubmission" });
  assert.equal(result.stage, "NEW");
  assert.equal(opportunity.stage, "NEW");
  assert.equal(opportunity.signalSource, "konative.com");
  assert.match(opportunity.notes, /Attribution: utm_source=konative\.com; utm_campaign=kon10-smoke/);
}

// Cal booking -> stage MEETING, source konative.com.
{
  const { result, opportunity } = await run({ ...base, schemaType: "calBooking" });
  assert.equal(result.stage, "MEETING");
  assert.equal(opportunity.stage, "MEETING");
  assert.equal(opportunity.signalSource, "konative.com");
  assert.match(opportunity.notes, /Attribution: utm_source=konative\.com; utm_campaign=kon10-smoke/);
}

// Lane enum is the live one; null/absent attribution must not throw or add a notes line.
for (const [audience, lane] of [["Tribal nation", "TRIBAL"], ["colo", "DATACENTER"], ["", "GENERAL"]]) {
  const { normalized } = await run({ ...base, schemaType: "contactSubmission", data: { ...base.data, audience } });
  assert.equal(normalized.lane, lane);
}
{
  const { opportunity } = await run({ ...base, schemaType: "contactSubmission", attribution: null });
  assert.doesNotMatch(opportunity.notes, /Attribution/);
}

// Wrong source / bad token rejected.
await assert.rejects(normalize({ ...base, source: "other", schemaType: "contactSubmission" }), /Invalid intake envelope/);
await assert.rejects(
  runNode("Validate + Normalize", { headers: {}, body: base }, { KONATIVE_INTAKE_TOKEN: TOKEN }),
  /Unauthorized/,
);

console.log("konative-intake-workflow-contract: ok");
