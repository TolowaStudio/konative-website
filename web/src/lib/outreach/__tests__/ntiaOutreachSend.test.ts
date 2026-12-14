import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { deliverNtiaRecipient, isCampaignSendEnabled } from "../../../../scripts/ntia-outreach-send";

const execFileAsync = promisify(execFile);

describe("K-12 ntia outreach send", () => {
  it("stays off unless KONATIVE_CAMPAIGN_SEND_ENABLED is true", () => {
    expect(isCampaignSendEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isCampaignSendEnabled({ KONATIVE_CAMPAIGN_SEND_ENABLED: "true" } as NodeJS.ProcessEnv)).toBe(true);
    expect(isCampaignSendEnabled({ KONATIVE_CAMPAIGN_SEND_ENABLED: "false" } as NodeJS.ProcessEnv)).toBe(false);
  });

  it("exits non-zero on --send when the campaign flag is unset", async () => {
    const env = { ...process.env };
    delete env.KONATIVE_CAMPAIGN_SEND_ENABLED;
    delete env.MAILGUN_API_KEY;
    delete env.MAILGUN_DOMAIN;
    const script = path.resolve(process.cwd(), "scripts/ntia-outreach-send.ts");
    const tsx = path.resolve(process.cwd(), "node_modules/.bin/tsx");
    const result = await execFileAsync(tsx, [script, "--send"], { env, cwd: process.cwd() }).then(
      () => ({ code: 0, stderr: "", stdout: "" }),
      (error: { code?: number; stderr?: string; stdout?: string }) => ({
        code: error.code ?? 1,
        stderr: error.stderr ?? "",
        stdout: error.stdout ?? "",
      }),
    );
    expect(result.code).not.toBe(0);
    expect(`${result.stderr}${result.stdout}`).toMatch(/KONATIVE_CAMPAIGN_SEND_ENABLED/);
    expect(`${result.stderr}${result.stdout}`).not.toMatch(/api\.mailgun\.net/);
  }, 20000);

  it("blocks a suppressed test address before Mailgun", async () => {
    const send = vi.fn();
    const result = await deliverNtiaRecipient({
      to: "dnc@example.com",
      subject: "s",
      html: "<p>h</p>",
      text: "t",
      dryRun: false,
      suppression: async () => ({ ok: true, blocked: ["dnc@example.com"] }),
      send,
    });
    expect(result).toMatchObject({ ok: false, reason: "suppressed", blocked: ["dnc@example.com"] });
    expect(send).not.toHaveBeenCalled();
  });
});
