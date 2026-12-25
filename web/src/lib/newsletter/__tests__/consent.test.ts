import { describe, expect, it } from "vitest";
import { POST } from "@/app/(frontend)/api/newsletter/subscribe/route";

describe("legacy newsletter subscribe API (retired KON-55)", () => {
  it("returns 410 Gone instead of calling Ghost", async () => {
    const res = await POST();
    expect(res.status).toBe(410);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toMatch(/retired/i);
  });
});