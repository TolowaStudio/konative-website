import { beforeEach, describe, expect, it, vi } from "vitest";

import { sendInquiryAutoReply } from "@/lib/forms/inquiryAutoReplySend";
import { createTwentySuppressionChecker } from "@/lib/outreach/suppression";

const SUPPRESSED_TEST_ADDRESS = "dnc+suppression-test@konative.com";

const enabledEnv = {
  INQUIRY_AUTO_REPLY_ENABLED: "true",
  POSTAL_ADDRESS: "1 Test St, Seattle, WA 98101",
  AUTO_REPLY_UNSUBSCRIBE_URL: "https://konative.com/unsub?t=x",
} as unknown as NodeJS.ProcessEnv;

describe("sendInquiryAutoReply", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("stays off when INQUIRY_AUTO_REPLY_ENABLED is unset", async () => {
    const send = vi.fn();
    const result = await sendInquiryAutoReply(
      { name: "Ada", email: "ada@example.org" },
      { env: {} as NodeJS.ProcessEnv, send },
    );
    expect(result).toEqual({ sent: false, reason: "disabled" });
    expect(send).not.toHaveBeenCalled();
  });

  it("blocks the suppressed test address before Mailgun", async () => {
    const send = vi.fn(async () => ({ ok: true, id: "should-not-send" }));
    const twenty = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: {
            people: {
              edges: [
                {
                  node: {
                    emails: { primaryEmail: SUPPRESSED_TEST_ADDRESS, additionalEmails: [] },
                    doNotContact: true,
                    outreachStatus: "DNC",
                  },
                },
              ],
              pageInfo: { hasNextPage: false },
            },
            notes: { edges: [], pageInfo: { hasNextPage: false } },
          },
        }),
        { status: 200 },
      ),
    );
    const checker = createTwentySuppressionChecker({
      fetchImpl: twenty,
      env: { TWENTY_API_TOKEN: "t", TWENTY_API_URL: "https://twenty.test" },
    });
    const result = await sendInquiryAutoReply(
      { name: "Test", email: SUPPRESSED_TEST_ADDRESS },
      { env: enabledEnv, suppression: checker, send },
    );
    expect(result).toEqual({ sent: false, reason: "suppressed" });
    expect(send).not.toHaveBeenCalled();
    expect(twenty).toHaveBeenCalled();
  });

  it("fails closed when the suppression source is down", async () => {
    const send = vi.fn();
    const checker = createTwentySuppressionChecker({
      fetchImpl: vi.fn(async () => {
        throw new Error("down");
      }),
      env: { TWENTY_API_TOKEN: "t", TWENTY_API_URL: "https://twenty.test" },
    });
    const result = await sendInquiryAutoReply(
      { name: "Ada", email: "ada@example.org" },
      { env: enabledEnv, suppression: checker, send },
    );
    expect(result).toEqual({ sent: false, reason: "suppression-check-failed" });
    expect(send).not.toHaveBeenCalled();
  });
});
