import { describe, it, expect, vi } from "vitest";
import { checkTwentySuppression } from "@/lib/newsletter/suppression";
import { sendInquiryAutoReply } from "@/lib/forms/inquiryAutoReplySend";
import { dispatchCanaryBatchMailgun } from "@/lib/outreach/campaign/dispatchBatchMailgun";
import { assertNotSuppressed, emailIsSuppressedForSend, suppressedTestAddress } from "@/lib/outreach/sendPaths";
import * as suppressionModule from "@/lib/outreach/suppression";

describe("K-09 send paths share one suppression check", () => {
  it("blocks the canonical suppressed test address", async () => {
    const testAddr = suppressedTestAddress();
    const blocked = async () => ({ ok: true as const, blocked: [testAddr] });
    const r = await assertNotSuppressed(testAddr, blocked);
    expect(r).toEqual({ ok: false, reason: "suppressed", blocked: [testAddr] });
  });

  it("K-11 newsletter check uses assertNotSuppressed semantics", async () => {
    vi.spyOn(suppressionModule, "createTwentySuppressionChecker").mockReturnValue(
      async () => ({ ok: true, blocked: ["listed@example.com"] }),
    );
    const sup = await checkTwentySuppression("listed@example.com");
    expect(sup).toEqual({ suppressed: true, reason: "listed" });
  });

  it("K-10 auto-reply never calls Mailgun when suppressed", async () => {
    const send = vi.fn();
    const env = {
      INQUIRY_AUTO_REPLY_ENABLED: "true",
      POSTAL_ADDRESS: "123 Main",
      AUTO_REPLY_UNSUBSCRIBE_URL: "https://konative.com/unsub",
    } as NodeJS.ProcessEnv;
    const result = await sendInquiryAutoReply(
      { name: "Pat", email: "dnc@example.com" },
      {
        env,
        suppression: async () => ({ ok: true, blocked: ["dnc@example.com"] }),
        send,
      },
    );
    expect(result).toEqual({ sent: false, reason: "suppressed" });
    expect(send).not.toHaveBeenCalled();
  });

  it("K-12 dispatch blocks suppressed recipient before Mailgun", async () => {
    process.env.MAILGUN_API_KEY = "k";
    process.env.MAILGUN_DOMAIN = "mg.konative.com";
    process.env.TWENTY_API_URL = "https://twenty.test";
    process.env.TWENTY_API_TOKEN = "t";
    const mailgunCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        mailgunCalls.push(String(url));
        return new Response(
          JSON.stringify({
            data: {
              people: {
                edges: [{ node: { emails: { primaryEmail: "dnc@example.com" }, doNotContact: true } }],
              },
            },
          }),
        );
      }),
    );
    try {
      const dispatch = await dispatchCanaryBatchMailgun({
        batch: {
          run_id: "r",
          status: "canary",
          audience: "warm",
          suppression_checked: true,
          touch: { subject: "s", html: "<p>h</p>", text: "t" },
          canary_recipient_count: 1,
          receipts: [],
        },
        to: "dnc@example.com",
        gate: { getMode: () => "off" },
      });
      expect(dispatch.ok).toBe(false);
      expect(dispatch).toMatchObject({ reason: "suppressed" });
      expect(mailgunCalls.some((u) => u.includes("api.mailgun.net"))).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      for (const k of ["MAILGUN_API_KEY", "MAILGUN_DOMAIN", "TWENTY_API_URL", "TWENTY_API_TOKEN"]) {
        delete process.env[k];
      }
    }
  });

  it("emailIsSuppressedForSend throws when Twenty is down", async () => {
    await expect(
      emailIsSuppressedForSend("a@b.com", async () => ({ ok: false, reason: "suppression-source-unreachable" })),
    ).rejects.toThrow("suppression-source-unreachable");
  });
});