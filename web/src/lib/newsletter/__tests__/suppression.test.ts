import { describe, it, expect, vi } from "vitest";
import { checkTwentySuppression } from "@/lib/newsletter/suppression";
import * as suppression from "@/lib/outreach/suppression";

describe("K-11 newsletter suppression", () => {
  it("fail-closed when Twenty is not configured", async () => {
    vi.spyOn(suppression, "createTwentySuppressionChecker").mockReturnValue(
      async () => ({ ok: false, reason: "suppression-source-not-configured" }),
    );
    expect(await checkTwentySuppression("a@b.com")).toEqual({
      suppressed: true,
      reason: "twenty_not_configured",
    });
  });

  it("clears addresses not on the suppression list", async () => {
    vi.spyOn(suppression, "createTwentySuppressionChecker").mockReturnValue(async () => ({ ok: true, blocked: [] }));
    expect(await checkTwentySuppression("ok@example.com")).toEqual({ suppressed: false });
  });
});