import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";

const mockCreate = vi.fn().mockResolvedValue({ _id: "mock-id-123" });

// Mock Sanity write client
vi.mock("@/sanity/writeClient", () => ({
  getSanityWriteClient: () => ({
    create: mockCreate,
    patch: vi.fn().mockReturnValue({
      set: vi.fn().mockReturnThis(),
      commit: vi.fn().mockResolvedValue({ _id: "mock-id-123" }),
    }),
  }),
}));

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

// Mock fetch for Brevo / CRM webhook calls
const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: async () => "" });
vi.stubGlobal("fetch", mockFetch);

const { submitForm, crmRouting } = await import("@/lib/forms/submit");

const testSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
});

describe("submitForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreate.mockResolvedValue({ _id: "mock-id-123" });
    mockFetch.mockResolvedValue({ ok: true, text: async () => "" });
    process.env.BREVO_API_KEY = "test-key";
    process.env.BREVO_FROM = "Konative <test@example.com>";
    process.env.BREVO_TO = "owner@example.com";
    delete process.env.CRM_WEBHOOK_REQUIRED;
    delete process.env.TWENTY_INTAKE_WEBHOOK_URL;
    delete process.env.INQUIRY_WEBHOOK_URL;
    delete process.env.TWENTY_INTAKE_WEBHOOK_TOKEN;
  });

  it("returns ok:true with an id when valid data is submitted", async () => {
    const result = await submitForm({
      schemaType: "contactInquiry",
      zodSchema: testSchema,
      payload: { name: "Jane Doe", email: "jane@example.com" },
      emailSubject: "Test Contact",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.id).toBe("mock-id-123");
    }
    expect(mockFetch).toHaveBeenCalledWith(
      BREVO_URL,
      expect.objectContaining({ method: "POST" }),
    );
  });

  it.each(["contactInquiry", "auditInquiry", "landSubmission", "capacityRequest", "investorProfile"])(
    "creates %s with a dotted id, which the public dataset does not serve anonymously",
    async (schemaType) => {
      await submitForm({
        schemaType,
        zodSchema: testSchema,
        payload: { name: "Jane Doe", email: "jane@example.com" },
        emailSubject: "Test",
      });
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          _type: schemaType,
          _id: expect.stringMatching(new RegExp(`^private\\.${schemaType}\\.[0-9a-f-]{36}$`)),
        }),
      );
    },
  );

  it("returns ok:false with errors when validation fails", async () => {
    const result = await submitForm({
      schemaType: "contactInquiry",
      zodSchema: testSchema,
      payload: { name: "", email: "not-an-email" },
      emailSubject: "Test Contact",
    });
    expect(result.ok).toBe(false);
    if (!result.ok && result.errors) {
      expect(result.errors.length).toBeGreaterThan(0);
    }
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("returns ok:false when BREVO_API_KEY is missing (fail-closed)", async () => {
    delete process.env.BREVO_API_KEY;
    const result = await submitForm({
      schemaType: "contactInquiry",
      zodSchema: testSchema,
      payload: { name: "Jane Doe", email: "jane@example.com" },
      emailSubject: "Test Contact",
    });
    expect(result.ok).toBe(false);
    if (!result.ok && !result.errors) {
      expect(result.message).toBe("Failed to send notification. Please try again.");
      expect(result.stage).toBe("notify");
      expect(result.id).toBe("mock-id-123");
    }
    expect(mockCreate).toHaveBeenCalledOnce();
  });

  it("persists the lead before a Brevo send failure (fail-closed)", async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 403, text: async () => "domain not verified" });
    const result = await submitForm({
      schemaType: "contactInquiry",
      zodSchema: testSchema,
      payload: { name: "Jane Doe", email: "jane@example.com" },
      emailSubject: "Test Contact",
    });
    expect(result.ok).toBe(false);
    if (!result.ok && !result.errors) {
      expect(result.message).toBe("Failed to send notification. Please try again.");
      expect(result.stage).toBe("notify");
      expect(result.id).toBe("mock-id-123");
    }
    expect(mockCreate).toHaveBeenCalledOnce();
    expect(mockFetch).toHaveBeenCalledWith(
      BREVO_URL,
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("still forwards to the CRM and returns ok:true when Brevo rejects the send", async () => {
    process.env.TWENTY_INTAKE_WEBHOOK_URL = "https://crm.example.com/webhook";
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 401, text: async () => "Key not found" }) // Brevo
      .mockResolvedValueOnce({ ok: true, text: async () => "" }); // CRM

    const result = await submitForm({
      schemaType: "contactInquiry",
      zodSchema: testSchema,
      payload: { name: "Jane Doe", email: "jane@example.com" },
      emailSubject: "Test Contact",
    });

    expect(result).toEqual({ ok: true, id: "mock-id-123" });
    expect(mockFetch).toHaveBeenCalledWith("https://crm.example.com/webhook", expect.objectContaining({ method: "POST" }));
  });

  it.each(["optional", "required"])("returns stage notify when Brevo and the %s CRM webhook both fail", async mode => {
    if (mode === "required") process.env.CRM_WEBHOOK_REQUIRED = "true";
    process.env.TWENTY_INTAKE_WEBHOOK_URL = "https://crm.example.com/webhook";
    mockFetch.mockResolvedValue({ ok: false, status: 500, text: async () => "down" });

    const result = await submitForm({
      schemaType: "contactInquiry",
      zodSchema: testSchema,
      payload: { name: "Jane Doe", email: "jane@example.com" },
      emailSubject: "Test Contact",
    });

    expect(result).toMatchObject({ ok: false, stage: "notify", id: "mock-id-123" });
  });

  it("returns ok:true when the optional CRM request throws after a good email", async () => {
    process.env.TWENTY_INTAKE_WEBHOOK_URL = "https://crm.example.com/webhook";
    mockFetch
      .mockResolvedValueOnce({ ok: true, text: async () => "" }) // Brevo
      .mockRejectedValueOnce(new Error("ETIMEDOUT")); // CRM

    const result = await submitForm({
      schemaType: "contactInquiry",
      zodSchema: testSchema,
      payload: { name: "Jane Doe", email: "jane@example.com" },
      emailSubject: "Test Contact",
    });

    expect(result).toEqual({ ok: true, id: "mock-id-123" });
  });

  it("returns ok:true when only the visitor's receipt email fails", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: true, text: async () => "" }) // internal notification
      .mockResolvedValueOnce({ ok: false, status: 400, text: async () => "bad recipient" }); // receipt

    const result = await submitForm({
      schemaType: "contactInquiry",
      zodSchema: testSchema,
      payload: { name: "Jane Doe", email: "jane@example.com" },
      emailSubject: "Test Contact",
      confirmationEmail: { to: "jane@example.com", subject: "Received", html: "<p>Received</p>" },
    });

    expect(result.ok).toBe(true);
  });

  it("trimmed trailing newline in BREVO_TO does not break send", async () => {
    process.env.BREVO_TO = "owner@example.com\n";
    const result = await submitForm({
      schemaType: "contactInquiry",
      zodSchema: testSchema,
      payload: { name: "Jane Doe", email: "jane@example.com" },
      emailSubject: "Test Contact",
    });
    expect(result.ok).toBe(true);
    const brevoCall = mockFetch.mock.calls.find(([url]) => url === BREVO_URL);
    expect(brevoCall).toBeDefined();
    const body = JSON.parse((brevoCall![1] as { body: string }).body);
    expect(body.to).toEqual([{ email: "owner@example.com" }]);
  });

  it("returns ok:true when optional CRM webhook fails (lead and email already succeeded)", async () => {
    process.env.TWENTY_INTAKE_WEBHOOK_URL = "https://crm.example.com/webhook";
    mockFetch
      .mockResolvedValueOnce({ ok: true, text: async () => "" }) // Brevo
      .mockResolvedValueOnce({ ok: false, status: 500, text: async () => "crm down" }); // CRM

    const result = await submitForm({
      schemaType: "contactInquiry",
      zodSchema: testSchema,
      payload: { name: "Jane Doe", email: "jane@example.com" },
      emailSubject: "Test Contact",
    });

    expect(result.ok).toBe(true);
    expect(mockCreate).toHaveBeenCalledOnce();
  });

  it("forwards UTM attribution and routes funding-field inquiries to Jake with automation skipped (G7)", async () => {
    process.env.TWENTY_INTAKE_WEBHOOK_URL = "https://crm.example.com/webhook";
    const send = (payload: Record<string, unknown>) =>
      submitForm({
        schemaType: "contactInquiry",
        zodSchema: z.object({}).passthrough(),
        payload,
        emailSubject: "Test Contact",
      });

    await send({ name: "A", email: "a@example.com", fundingProgram: "TBCP award", utm_source: "newsletter", utm_campaign: "k06" });
    const crmCall = () => {
      const call = mockFetch.mock.calls.find(c => c[0] === "https://crm.example.com/webhook");
      expect(call, "CRM webhook was not called").toBeDefined();
      return JSON.parse(call![1].body);
    };
    let crm = crmCall();
    expect(crm.attribution).toEqual({ utm_source: "newsletter", utm_campaign: "k06" });
    expect(crm.routing).toEqual({ owner: "jake", skipAutomation: true, reason: "funding-field-filled" });

    mockFetch.mockClear();
    await send({ name: "B", email: "b@example.com", fundingProgram: "   " });
    crm = crmCall();
    expect(crm.routing.skipAutomation).toBe(false);
  });

  it("returns ok:false when CRM_WEBHOOK_REQUIRED=true and webhook fails (fail-closed after persist)", async () => {
    process.env.CRM_WEBHOOK_REQUIRED = "true";
    process.env.TWENTY_INTAKE_WEBHOOK_URL = "https://crm.example.com/webhook";
    mockFetch
      .mockResolvedValueOnce({ ok: true, text: async () => "" }) // Brevo
      .mockResolvedValueOnce({ ok: false, status: 500, text: async () => "crm down" }); // CRM

    const result = await submitForm({
      schemaType: "contactInquiry",
      zodSchema: testSchema,
      payload: { name: "Jane Doe", email: "jane@example.com" },
      emailSubject: "Test Contact",
    });

    expect(result.ok).toBe(false);
    if (!result.ok && !result.errors) {
      expect(result.message).toBe("Failed to route inquiry. Please try again.");
      expect(result.stage).toBe("crm");
      expect(result.id).toBe("mock-id-123");
    }
    expect(mockCreate).toHaveBeenCalledOnce();
  });

  it("returns ok:false when CRM_WEBHOOK_REQUIRED=true but webhook URL is missing", async () => {
    process.env.CRM_WEBHOOK_REQUIRED = "true";

    const result = await submitForm({
      schemaType: "contactInquiry",
      zodSchema: testSchema,
      payload: { name: "Jane Doe", email: "jane@example.com" },
      emailSubject: "Test Contact",
    });

    expect(result.ok).toBe(false);
    if (!result.ok && !result.errors) {
      expect(result.message).toBe("Failed to route inquiry. Please try again.");
      expect(result.stage).toBe("crm");
      expect(result.id).toBe("mock-id-123");
    }
    expect(mockCreate).toHaveBeenCalledOnce();
  });
});

import { contactSchema } from "@/lib/forms/schemas/contact";

describe("contactSchema audience field", () => {
  it("preserves a known audience slug on the parsed payload", () => {
    const parsed = contactSchema.safeParse({
      name: "Jane",
      email: "jane@example.com",
      organization: "Test",
      audience: "tribes",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.audience).toBe("tribes");
    }
  });

  it("treats audience as optional", () => {
    const parsed = contactSchema.safeParse({
      name: "Jane",
      email: "jane@example.com",
      organization: "Test",
    });
    expect(parsed.success).toBe(true);
  });
});

describe("contactSchema campaign metadata", () => {
  it("preserves tribal scope builder metadata on the parsed payload", () => {
    const parsed = contactSchema.safeParse({
      name: "Jane",
      email: "jane@example.com",
      organization: "Test Tribe",
      audience: "tribes",
      context: "tbcp3-negp-scope-builder",
      campaign: "tribal-2026",
      segment: "A",
      awardSlug: "test-tribe",
      lane: "tbcp3",
      source: "konative.com",
      approvalStatus: "needs-review",
      scopeTool: "tribal-voice-to-scope",
      scopeMarkdown: "# Scope",
      scopeAnswers: [
        {
          id: "locations",
          label: "Locations",
          prompt: "Which sites?",
          value: "Clinic and government center",
        },
      ],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.context).toBe("tbcp3-negp-scope-builder");
      expect(parsed.data.scopeAnswers?.[0]?.id).toBe("locations");
    }
  });
});

describe("crmRouting (K-E6 channel partner)", () => {
  it("routes partnership project type to channel-partner-desk", () => {
    expect(crmRouting({ projectType: "partnership" })).toEqual({
      owner: "channel-partner-desk",
      skipAutomation: false,
      reason: "partnership-inquiry",
    });
  });

  it("still prioritizes funding-field routing to Jake (G7)", () => {
    expect(crmRouting({ projectType: "partnership", fundingProgram: "BEAD" })).toEqual({
      owner: "jake",
      skipAutomation: true,
      reason: "funding-field-filled",
    });
  });
});
