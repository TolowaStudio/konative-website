import { describe, it, expect, vi } from "vitest";
import { sendInquiryAutoReply } from "@/lib/forms/inquiryAutoReplySend";

const env = {
  INQUIRY_AUTO_REPLY_ENABLED: "true",
  POSTAL_ADDRESS: "123 Main St",
  AUTO_REPLY_UNSUBSCRIBE_URL: "https://konative.com/unsubscribe",
} as NodeJS.ProcessEnv;

describe("sendInquiryAutoReply (K-10)", () => {
  it("stays off when the channel flag is false", async () => {
    const result = await sendInquiryAutoReply(
      { email: "a@b.com", name: "A" },
      { env: { ...env, INQUIRY_AUTO_REPLY_ENABLED: "false" } as NodeJS.ProcessEnv },
    );
    expect(result).toEqual({ sent: false, reason: "disabled" });
  });

  it("calls Mailgun path only after suppression clears", async () => {
    const send = vi.fn().mockResolvedValue({ ok: true, id: "mg-1" });
    const suppression = vi.fn(async () => ({ ok: true as const, blocked: [] as string[] }));
    const result = await sendInquiryAutoReply({ email: "ok@example.com", name: "Ok" }, { env, send, suppression });
    expect(result.sent).toBe(true);
    expect(suppression).toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ to: "ok@example.com", tags: ["inquiry-auto-reply", "k-10"] }),
      { suppression },
    );
  });
});