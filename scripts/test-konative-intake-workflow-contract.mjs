#!/usr/bin/env node
/**
 * KON-10 / KON-87: walks the checked-in n8n export node by node (Code, HTTP and IF)
 * against a stateful fake Twenty, and asserts one follow-up task per booking.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const workflow = JSON.parse(
  readFileSync(join(root, "docs/operations/n8n/konative-twenty-intake.workflow.json"), "utf8"),
);
const nodes = new Map(workflow.nodes.map((n) => [n.name, n]));
const PLURAL = { Company: "companies", Person: "people", Opportunity: "opportunities", Task: "tasks" };

/** In-memory Twenty. `failOnce` names an operation that returns a GraphQL error one time. */
function fakeTwenty() {
  const db = { companies: [], people: [], opportunities: [], tasks: [] };
  const failOnce = new Set();
  function gql({ query, variables }) {
    const created = query.match(/create(Company|Person|Opportunity|Task)\(/)?.[1];
    const table = created ? PLURAL[created] : query.match(/(companies|people|opportunities|tasks)\(filter/)?.[1];
    assert.ok(table, `unexpected query: ${query}`);
    const op = created ? `create${created}` : table;
    if (failOnce.delete(op)) return { errors: [{ message: `${op} failed` }] };
    if (created) {
      const row = { ...variables.input, id: `${table}-${db[table].length + 1}` };
      db[table].push(row);
      return { data: { [op]: row } };
    }
    const matches = (row, filter) =>
      Object.entries(filter).every(([k, v]) => ("eq" in v ? row[k] === v.eq : matches(row[k] ?? {}, v)));
    const edges = db[table].filter((row) => matches(row, variables.filter)).slice(0, 1);
    return { data: { [table]: { edges: edges.map((node) => ({ node })) } } };
  }
  return { db, failOnce, gql };
}

/** Runs one execution from the webhook node and returns the webhook response body. */
function execute(envelope, twenty) {
  const outputs = new Map();
  const ref = (name) => ({ isExecuted: outputs.has(name), item: { json: outputs.get(name) } });
  const scope = (body, $json) =>
    new Function("$", "$json", "$input", `return (${body});`)(ref, $json, { first: () => ({ json: $json }) });
  const expression = (value, $json) =>
    typeof value === "string" && value.startsWith("={{") ? scope(value.slice(3, -2), $json) : value;

  let name = "Konative Intake";
  let json = { headers: {}, body: envelope };
  for (let steps = 0; steps < 40; steps++) {
    const node = nodes.get(name);
    assert.ok(node, `${name} node missing`);
    let branch = 0;
    if (node.type === "n8n-nodes-base.code") {
      json = scope(`(() => {${node.parameters.jsCode}\n})()`, json)[0].json;
    } else if (node.type === "n8n-nodes-base.httpRequest") {
      json = twenty.gql(JSON.parse(expression(node.parameters.jsonBody, json)));
    } else if (node.type === "n8n-nodes-base.if") {
      const { conditions, combinator } = node.parameters.conditions;
      assert.equal(combinator, "or");
      const hit = conditions.some((c) => {
        assert.equal(c.operator.operation, "gt");
        return expression(c.leftValue, json) > c.rightValue;
      });
      branch = hit ? 0 : 1;
    } else if (node.type === "n8n-nodes-base.respondToWebhook") {
      return json;
    }
    outputs.set(name, json);
    const next = workflow.connections[name]?.main?.[branch]?.[0]?.node;
    assert.ok(next, `${name} has no output ${branch}`);
    name = next;
  }
  assert.fail("workflow did not reach a response");
}

const envelope = (schemaType, sanityDocumentId, data = {}) => ({
  source: "konative.com",
  schemaType,
  sanityDocumentId,
  submittedAt: "2026-12-15T00:00:00.000Z",
  data: { email: "kon87-test@tolowa.studio", name: "KON-87 TEST", organization: "KON-87 TEST Co", ...data },
});
const booking = envelope("calBooking", "cal-abc123");

// A Cal.com retry of the same booking creates nothing new.
{
  const twenty = fakeTwenty();
  const first = execute(booking, twenty);
  const retry = execute(booking, twenty);
  execute(booking, twenty);
  assert.equal(twenty.db.tasks.length, 1, "second createTask for the same booking");
  assert.equal(twenty.db.opportunities.length, 1);
  assert.equal(retry.taskId, first.taskId);
  assert.equal(retry.taskWarning, null);
  assert.equal(twenty.db.tasks[0].title, "Konative call booked: KON-87 TEST Co [cal-abc123]");
  assert.equal(twenty.db.opportunities[0].stage, "MEETING");
  assert.equal(twenty.db.opportunities[0].signalSource, "konative.com");

  // A different booking by the same organization still gets its own task.
  execute(envelope("calBooking", "cal-def456"), twenty);
  assert.equal(twenty.db.tasks.length, 2);
}

// If the first task write failed, the retry creates it even though the opportunity exists.
{
  const twenty = fakeTwenty();
  twenty.failOnce.add("createTask");
  assert.equal(execute(booking, twenty).taskWarning, "createTask failed");
  assert.ok(execute(booking, twenty).taskId);
  assert.equal(twenty.db.tasks.length, 1);
}

// If the task lookup errors, do not create blind: report it instead.
{
  const twenty = fakeTwenty();
  twenty.failOnce.add("tasks");
  const result = execute(booking, twenty);
  assert.equal(result.taskWarning, "tasks failed");
  assert.equal(twenty.db.tasks.length, 0);
}

// Contact form: stage NEW and the live lane enum.
for (const [audience, lane] of [["Tribal nation", "TRIBAL"], ["colo", "DATACENTER"], ["", "GENERAL"]]) {
  const twenty = fakeTwenty();
  execute(envelope("contactSubmission", "doc-1", { audience }), twenty);
  assert.equal(twenty.db.opportunities[0].stage, "NEW");
  assert.equal(twenty.db.opportunities[0].lane, lane);
  assert.equal(twenty.db.tasks[0].title, "Review Konative inquiry: KON-87 TEST Co [doc-1]");
  // This Twenty workspace has no opportunity notes field.
  assert.ok(!("notes" in twenty.db.opportunities[0]));
}

assert.throws(() => execute({ ...booking, source: "other" }, fakeTwenty()), /Invalid intake envelope/);
assert.equal(nodes.get("Konative Intake").parameters.authentication, "headerAuth");

console.log("konative-intake-workflow-contract: ok");
