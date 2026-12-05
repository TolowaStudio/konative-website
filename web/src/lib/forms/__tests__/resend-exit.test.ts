import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(process.cwd(), "..");

describe("TS-4957 Resend exit (staging deploy wiring)", () => {
  it("Cloud Run deploy workflow binds Brevo secrets, not RESEND_*", () => {
    const yml = readFileSync(resolve(repoRoot, ".github/workflows/deploy-cloud-run.yml"), "utf8");
    expect(yml).toMatch(/BREVO_API_KEY=konative-BREVO_API_KEY/);
    expect(yml).not.toMatch(/RESEND_/);
  });

  it("form notify module does not reference RESEND env vars", () => {
    const submit = readFileSync(resolve(process.cwd(), "src/lib/forms/submit.ts"), "utf8");
    expect(submit).not.toMatch(/RESEND_/);
    expect(submit).toMatch(/BREVO_API_KEY/);
  });
});