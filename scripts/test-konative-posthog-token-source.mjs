#!/usr/bin/env node
/**
 * KON-76: the deploy makes no Secret Manager read for the PostHog project token.
 * The token comes from the GitHub repository variable NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN.
 * Static contract over the workflow, the Cloud Build file and the provision script.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");

const RETIRED_SECRET = "posthog-konative-web-project-token";
const FILES = [
  ".github/workflows/deploy-cloud-run.yml",
  "web/cloudbuild.posthog.yaml",
  "scripts/gcp-provision-konative.sh",
];

test("deploy workflow reads no Secret Manager secret", () => {
  const wf = read(".github/workflows/deploy-cloud-run.yml");
  assert.doesNotMatch(wf, /get-secretmanager-secrets/);
  assert.doesNotMatch(wf, /secretmanager/i);
  assert.doesNotMatch(wf, /gcloud secrets/);
});

test("no file in the deploy path names the retired Secret Manager secret", () => {
  for (const rel of FILES) {
    assert.ok(!read(rel).includes(RETIRED_SECRET), `${rel} still references ${RETIRED_SECRET}`);
  }
});

test("build reads the PostHog token from the repository variable", () => {
  const wf = read(".github/workflows/deploy-cloud-run.yml");
  assert.match(wf, /NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: \$\{\{ vars\.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN \}\}/);
  assert.match(wf, /--build-arg NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN="\$\{NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN\}"/);
});

test("the provision script neither reads nor creates a PostHog secret", () => {
  const sh = read("scripts/gcp-provision-konative.sh");
  assert.doesNotMatch(sh, /posthog[^\n]*secrets (describe|create)/i);
  assert.doesNotMatch(sh, /BUILD_POSTHOG_SECRET/);
});
