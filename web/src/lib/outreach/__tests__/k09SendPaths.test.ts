import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { evaluateInquiryAutoReply, isAutoReplyEnabled } from "@/lib/forms/autoReply";
import { checkTwentySuppression } from "@/lib/newsletter/suppression";
import { sendOutreachEmail } from "@/lib/outreach/mailgun";
import { isCampaignSendEnabled } from "../../../../scripts/ntia-outreach-send";

const DNC = "k09-suppression-test@example.com";
const JULY = "k09-july-bulk-test@example.com";

function twentyResponse(query: string): Response {
  if (query.includes("notes(")) {
    return Response.json({
      data: {
        notes: {
          edges: [
            {
              node: {
                noteTargets: {
                  edges: [
                    {
                      node: {
                        targetPerson: {
                          emails: { primaryEmail: JULY, additionalEmails: [] },
                        },
                      },
                    },
                  ],
                },
              },
            },
          ],
          pageInfo: { hasNextPage: false },
        },
      },
    });
  }
  return Response.json({
    data: {
      people: {
        edges: [
          {
            node: {
              emails: { primaryEmail: DNC, additionalEmails: [] },
              doNotContact: true,
              mailable: true,
              outreachStatus: "NOT_CONTACTED",
            },
          },
        ],
        pageInfo: { hasNextPage: false },
      },
    },
  });
}

function stubTwenty() {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes("api.mailgun.net")) {
      throw new Error("mailgun should not be called");
    }
    const query = JSON.parse(String(init?.body)).query as string;
    return twentyResponse(query);
  });
}

const envKeys = [
  "INQUIRY_AUTO_REPLY_ENABLED",
  "POSTAL_ADDRESS",
  "AUTO_REPLY_UNSUBSCRIBE_URL",
  "TWENTY_API_TOKEN",
  "TWENTY_API_URL",
  "MAILGUN_API_KEY",
  "MAILGUN_DOMAIN",
  "KONATIVE_CAMPAIGN_SEND_ENABLED",
] as const;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("K-09 send paths", () => {
  it("leaves K-10 and K-12 flags off", () => {
    expect(isAutoReplyEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isCampaignSendEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isCampaignSendEnabled({ KONATIVE_CAMPAIGN_SEND_ENABLED: "false" } as NodeJS.ProcessEnv)).toBe(false);
    const tribal = readFileSync(path.resolve(process.cwd(), "scripts/tribal-outreach-send.ts"), "utf8");
    expect(tribal).toContain("ALLOW_TRIBAL_OUTREACH_LIVE === 'true'");
    expect(tribal.indexOf("await assertNotSuppressed(")).toBeGreaterThan(0);
    expect(tribal.indexOf("await assertNotSuppressed(")).toBeLessThan(tribal.lastIndexOf("await sendResendEmail("));
  });

  it("K-10 blocks the do-not-contact proof address through the shared check", async () => {
    const prev = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    process.env.INQUIRY_AUTO_REPLY_ENABLED = "true";
    process.env.POSTAL_ADDRESS = "1 Test St, Seattle, WA 98101";
    process.env.AUTO_REPLY_UNSUBSCRIBE_URL = "https://konative.com/unsub?t=x";
    process.env.TWENTY_API_TOKEN = "t";
    process.env.TWENTY_API_URL = "https://twenty.test";
    vi.stubGlobal("fetch", stubTwenty());
    try {
      await expect(evaluateInquiryAutoReply({ name: "Proof", email: DNC })).resolves.toEqual({
        send: false,
        reason: "suppressed",
      });
    } finally {
      for (const key of envKeys) {
        const value = prev[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("K-11 blocks the July proof address through the shared check", async () => {
    const prevToken = process.env.TWENTY_API_TOKEN;
    const prevUrl = process.env.TWENTY_API_URL;
    process.env.TWENTY_API_TOKEN = "t";
    process.env.TWENTY_API_URL = "https://twenty.test";
    vi.stubGlobal("fetch", stubTwenty());
    try {
      await expect(checkTwentySuppression(JULY)).resolves.toEqual({ suppressed: true, reason: "listed" });
    } finally {
      if (prevToken === undefined) delete process.env.TWENTY_API_TOKEN;
      else process.env.TWENTY_API_TOKEN = prevToken;
      if (prevUrl === undefined) delete process.env.TWENTY_API_URL;
      else process.env.TWENTY_API_URL = prevUrl;
    }
  });

  it("K-12 blocks the proof addresses before Mailgun", async () => {
    const prev = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    process.env.MAILGUN_API_KEY = "k";
    process.env.MAILGUN_DOMAIN = "mg.konative.com";
    process.env.TWENTY_API_TOKEN = "t";
    process.env.TWENTY_API_URL = "https://twenty.test";
    const fetchImpl = stubTwenty();
    vi.stubGlobal("fetch", fetchImpl);
    try {
      await expect(
        sendOutreachEmail({ to: DNC, subject: "s", html: "<p>h</p>" }),
      ).resolves.toMatchObject({ ok: false, reason: "suppressed", blocked: [DNC] });
      await expect(
        sendOutreachEmail({ to: "K09-July-Bulk-Test@example.com", subject: "s", html: "<p>h</p>" }),
      ).resolves.toMatchObject({ ok: false, reason: "suppressed", blocked: [JULY] });
      expect(fetchImpl.mock.calls.some((call) => String(call[0]).includes("api.mailgun.net"))).toBe(false);
    } finally {
      for (const key of envKeys) {
        const value = prev[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
