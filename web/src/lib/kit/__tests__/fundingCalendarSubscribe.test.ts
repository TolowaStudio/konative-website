import { describe, expect, it, vi } from "vitest";
import { submitKitFundingCalendarSignup } from "@/lib/kit/fundingCalendarSubscribe";
import { KIT_FUNDING_CALENDAR_FORM_ACTION } from "@/content/tribalFundingCalendar2027";

describe("submitKitFundingCalendarSignup", () => {
  it("returns success when Kit accepts the submission", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true })) as unknown as typeof fetch;
    await expect(submitKitFundingCalendarSignup("test@tribe.gov", fetchImpl)).resolves.toBe(
      "success",
    );
    expect(fetchImpl).toHaveBeenCalledWith(
      KIT_FUNDING_CALENDAR_FORM_ACTION,
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("returns error when Kit rejects the submission (4xx)", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 422 })) as unknown as typeof fetch;
    await expect(submitKitFundingCalendarSignup("bad@", fetchImpl)).resolves.toBe("error");
  });

  it("returns error on network failure", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("network");
    }) as unknown as typeof fetch;
    await expect(submitKitFundingCalendarSignup("test@tribe.gov", fetchImpl)).resolves.toBe(
      "error",
    );
  });
});