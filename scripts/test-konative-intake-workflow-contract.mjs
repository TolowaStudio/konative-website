#!/usr/bin/env node
/**
 * KON-10: checked-in n8n export must match the site intake contract (stage + lanes).
 * Fails until konative-twenty-intake.workflow.json encodes calBooking → MEETING.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const workflowPath = join(root, "docs/operations/n8n/konative-twenty-intake.workflow.json");
const raw = readFileSync(workflowPath, "utf8");
const workflow = JSON.parse(raw);

const upsert = workflow.nodes.find((n) => n.name === "Upsert Twenty Records");
assert.ok(upsert?.parameters?.jsCode, "Upsert Twenty Records node missing");

const code = upsert.parameters.jsCode;
assert.match(code, /calBooking/, "upsert must branch on calBooking schemaType");
assert.match(code, /MEETING/, "upsert must set MEETING stage for bookings");
assert.doesNotMatch(code, /DATA_CENTER/, "stale DATA_CENTER lane must not remain in upsert export");

const validate = workflow.nodes.find((n) => n.name === "Validate + Normalize");
assert.ok(validate?.parameters?.jsCode, "Validate + Normalize node missing");
const validateCode = validate.parameters.jsCode;
assert.match(validateCode, /payload\.attribution/, "validate must pass attribution through");
assert.match(validateCode, /DATACENTER/, "validate must use live DATACENTER lane enum");
assert.doesNotMatch(validateCode, /DATA_CENTER/, "stale DATA_CENTER lane must not remain in validate export");

console.log("konative-intake-workflow-contract: ok");