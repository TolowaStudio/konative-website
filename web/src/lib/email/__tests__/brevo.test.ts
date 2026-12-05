import { describe, expect, it, vi } from "vitest";
import { BREVO_EMAIL_URL, parseMailboxAddress, sendBrevoEmail } from "@/lib/email/brevo";

describe("parseMailboxAddress", () => {
  it("parses a display name and angle-bracket address", () => {
    expect(parseMailboxAddress("Konative <dispatch@konative.com>")).toEqual({
      name: "Konative",
      email: "dispatch@konative.com",
    });
  });

  it("parses a bare email", () => {
    expect(parseMailboxAddress("owner@example.com")).toEqual({ email: "owner@example.com" });
  });
});

describe("sendBrevoEmail", () => {
  it("posts html to the Brevo transactional endpoint", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, text: async () => "" });
    await sendBrevoEmail({
      apiKey: "xkeysib-test",
      from: "Konative <dispatch@konative.com>",
      to: "owner@example.com",
      subject: "Hello",
      html: "<p>Hi</p>",
      logLabel: "test",
      fetchImpl,
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      BREVO_EMAIL_URL,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "api-key": "xkeysib-test" }),
      }),
    );
    const body = JSON.parse((fetchImpl.mock.calls[0][1] as { body: string }).body);
    expect(body.sender).toEqual({ name: "Konative", email: "dispatch@konative.com" });
    expect(body.to).toEqual([{ email: "owner@example.com" }]);
    expect(body.htmlContent).toBe("<p>Hi</p>");
  });
});