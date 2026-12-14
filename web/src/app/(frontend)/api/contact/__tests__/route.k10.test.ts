import { beforeEach, describe, expect, it, vi } from "vitest";

const submitFormMock = vi.hoisted(() => vi.fn());
const sendInquiryAutoReply = vi.hoisted(() => vi.fn());

vi.mock("@/lib/forms/submit", () => ({
  submitForm: submitFormMock,
}));

vi.mock("@/lib/forms/inquiryAutoReplySend", () => ({
  sendInquiryAutoReply,
}));

async function loadPost() {
  vi.resetModules();
  const { POST } = await import("../route");
  return POST;
}

const validPayload = {
  name: "Test User",
  email: "test@example.com",
  organization: "Test Org",
};

describe("POST /api/contact K-10", () => {
  beforeEach(() => {
    submitFormMock.mockReset();
    sendInquiryAutoReply.mockReset();
    sendInquiryAutoReply.mockResolvedValue({ sent: false, reason: "disabled" });
    submitFormMock.mockResolvedValue({ ok: true, id: "sanity-doc-1" });
  });

  it("calls the shared auto-reply path after a stored inquiry", async () => {
    const POST = await loadPost();
    const response = await POST(
      new Request("https://konative.com/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validPayload),
      }),
    );
    expect(response.status).toBe(200);
    expect(submitFormMock).toHaveBeenCalledOnce();
    expect(sendInquiryAutoReply).toHaveBeenCalledWith({
      name: "Test User",
      email: "test@example.com",
      fundingProgram: undefined,
    });
  });

  it("does not auto-reply when the inquiry was not stored", async () => {
    submitFormMock.mockResolvedValue({
      ok: false,
      errors: [{ path: "email", message: "Valid email required" }],
    });
    const POST = await loadPost();
    await POST(
      new Request("https://konative.com/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validPayload),
      }),
    );
    expect(sendInquiryAutoReply).not.toHaveBeenCalled();
  });
});
