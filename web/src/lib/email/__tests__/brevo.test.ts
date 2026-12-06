import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseEmailFrom, sendTransactionalEmail } from "@/lib/email/brevo";

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

describe("parseEmailFrom", () => {
  it("parses Name <email> format", () => {
    expect(parseEmailFrom("Konative <dispatch@konative.com>")).toEqual({
      name: "Konative",
      email: "dispatch@konative.com",
    });
  });

  it("parses bare email", () => {
    expect(parseEmailFrom("team@konative.com")).toEqual({ email: "team@konative.com" });
  });
});

describe("sendTransactionalEmail", () => {
  const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: async () => "" });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", mockFetch);
    process.env.BREVO_API_KEY = "xkeysib-test";
    process.env.BREVO_FROM = "Konative <dispatch@konative.com>";
    process.env.BREVO_TO = "owner@example.com";
  });

  it("posts to Brevo with api-key header and htmlContent", async () => {
    await sendTransactionalEmail({
      to: "owner@example.com",
      from: "Konative <dispatch@konative.com>",
      subject: "Hi",
      html: "<p>Test</p>",
      logLabel: "unit test",
    });

    expect(mockFetch).toHaveBeenCalledWith(
      BREVO_URL,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "api-key": "xkeysib-test" }),
      }),
    );
    const body = JSON.parse((mockFetch.mock.calls[0][1] as { body: string }).body);
    expect(body.to).toEqual([{ email: "owner@example.com" }]);
    expect(body.sender).toEqual({ name: "Konative", email: "dispatch@konative.com" });
    expect(body.htmlContent).toBe("<p>Test</p>");
  });

  it("throws when BREVO_API_KEY is missing (fail-closed)", async () => {
    delete process.env.BREVO_API_KEY;
    await expect(
      sendTransactionalEmail({
        to: "a@b.com",
        from: "Konative <dispatch@konative.com>",
        subject: "Hi",
        html: "<p>x</p>",
        logLabel: "unit test",
      }),
    ).rejects.toThrow("BREVO_API_KEY not configured");
    expect(mockFetch).not.toHaveBeenCalled();
  });
});