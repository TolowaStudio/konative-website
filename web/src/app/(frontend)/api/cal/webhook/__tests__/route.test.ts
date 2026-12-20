import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const SECRET = "test-cal-secret";
const rand = () => `t-${Math.random().toString(36).slice(2)}`;
const intakeToken = rand();
const ingestToken = rand();

const bookingBody = {
  triggerEvent: "BOOKING_CREATED",
  createdAt: "2026-11-16T20:00:00.000Z",
  payload: {
    uid: "abc123",
    title: "15 min between Jeramey James and Pat Rivers",
    startTime: "2026-11-18T17:00:00.000Z",
    endTime: "2026-11-18T17:15:00.000Z",
    additionalNotes: "Tribal broadband",
    attendees: [{ name: "Pat Rivers", email: "Pat@Example.org", timeZone: "America/Los_Angeles" }],
    responses: { organization: { value: "Example Nation", isHidden: false } },
  },
};

function sign(raw: string, secret = SECRET) {
  return createHmac("sha256", secret).update(raw).digest("hex");
}

async function post(body: unknown, opts: { signature?: string | null; raw?: string; url?: string } = {}) {
  vi.resetModules();
  const { POST } = await import("../route");
  const raw = opts.raw ?? JSON.stringify(body);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const sig = opts.signature === undefined ? sign(raw) : opts.signature;
  if (sig !== null) headers["x-cal-signature-256"] = sig;
  return POST(new Request(opts.url ?? "https://konative.com/api/cal/webhook", { method: "POST", headers, body: raw }));
}

const crmCalls = () => mockFetch.mock.calls.filter(([url]) => url === "https://n8n.test/webhook/konative-intake");
const BREVO_URL = "https://api.brevo.com/v3/smtp/email";
const brevoCalls = () => mockFetch.mock.calls.filter(([url]) => url === BREVO_URL);

describe("POST /api/cal/webhook", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue({ ok: true, text: async () => "" });
    process.env.CAL_WEBHOOK_SECRET = SECRET;
    process.env.TWENTY_INTAKE_WEBHOOK_URL = "https://n8n.test/webhook/konative-intake";
    process.env.TWENTY_INTAKE_WEBHOOK_TOKEN = intakeToken;
    process.env.BREVO_API_KEY = "xkeysib-test";
    process.env.BREVO_FROM = "Konative <dispatch@konative.com>";
    process.env.BREVO_TO = "owner@example.com";
    delete process.env.CRM_WEBHOOK_REQUIRED;
    delete process.env.CAL_WEBHOOK_EVENT_SLUGS;
  });

  it("returns 503 and does nothing when CAL_WEBHOOK_SECRET is unset", async () => {
    delete process.env.CAL_WEBHOOK_SECRET;
    const res = await post(bookingBody);
    expect(res.status).toBe(503);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects a missing signature with 401 and forwards nothing", async () => {
    const res = await post(bookingBody, { signature: null });
    expect(res.status).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects a signature made with the wrong secret with 401", async () => {
    const raw = JSON.stringify(bookingBody);
    const res = await post(bookingBody, { raw, signature: sign(raw, "other-secret") });
    expect(res.status).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects a body altered after signing with 401", async () => {
    const signed = sign(JSON.stringify(bookingBody));
    const tampered = JSON.stringify({ ...bookingBody, payload: { ...bookingBody.payload, uid: "evil" } });
    const res = await post(null, { raw: tampered, signature: signed });
    expect(res.status).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("creates the CRM opportunity envelope and emails the team on BOOKING_CREATED", async () => {
    const res = await post(bookingBody);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ success: true, id: "cal-abc123" });

    const crm = crmCalls();
    expect(crm).toHaveLength(1);
    const init = crm[0][1] as { headers: Record<string, string>; body: string };
    expect(init.headers.Authorization).toBe(`Bearer ${intakeToken}`);
    const sent = JSON.parse(init.body);
    expect(sent.source).toBe("konative.com");
    expect(sent.schemaType).toBe("calBooking");
    expect(sent.sanityDocumentId).toBe("cal-abc123");
    expect(sent.data).toMatchObject({
      name: "Pat Rivers",
      email: "pat@example.org",
      organization: "Example Nation",
    });
    expect(sent.data.requirement).toContain("2026-11-18T17:00:00.000Z");
    expect(sent.data.requirement).toContain("Tribal broadband");
    // This fixture carries no UTMs: attribution is explicit "unknown", not an invented campaign.
    expect(sent.attribution).toMatchObject({ utm_source: "unknown" });
    expect(sent.attribution.utm_campaign).toBeUndefined();

    const mail = brevoCalls();
    expect(mail).toHaveLength(1);
    const mailBody = JSON.parse((mail[0][1] as { body: string }).body);
    expect(mailBody.to).toEqual([{ email: "owner@example.com" }]);
    expect(mailBody.subject).toContain("Pat Rivers");
  });

  it("forwards the booking's real UTMs (tracking, metadata, hidden responses) as CRM attribution", async () => {
    const res = await post({
      ...bookingBody,
      payload: {
        ...bookingBody.payload,
        type: "15min",
        tracking: { utm_source: "linkedin" },
        metadata: { utm_source: "ignored-by-tracking", utm_medium: "social" },
        responses: {
          ...bookingBody.payload.responses,
          utm_campaign: { value: "tribal-q1", isHidden: true },
          utm_content: { value: "hero-cta", isHidden: true },
        },
      },
    });
    expect(res.status).toBe(200);
    const sent = JSON.parse((crmCalls()[0][1] as { body: string }).body);
    expect(sent.attribution).toMatchObject({
      utm_source: "linkedin",
      utm_medium: "social",
      utm_campaign: "tribal-q1",
      utm_content: "hero-cta",
    });
  });

  it("uses the event slug as utm_content when the booking's UTMs carry none", async () => {
    const res = await post({
      ...bookingBody,
      payload: { ...bookingBody.payload, type: "15min", metadata: { utm_source: "newsletter" } },
    });
    expect(res.status).toBe(200);
    const sent = JSON.parse((crmCalls()[0][1] as { body: string }).body);
    expect(sent.attribution).toMatchObject({ utm_source: "newsletter", utm_content: "15min" });
    expect(sent.attribution.utm_campaign).toBeUndefined();
  });

  it("returns 502 (so Cal.com retries) when the CRM webhook is not configured, even with CRM_WEBHOOK_REQUIRED unset", async () => {
    delete process.env.TWENTY_INTAKE_WEBHOOK_URL;
    const res = await post(bookingBody);
    expect(res.status).toBe(502);
    expect(brevoCalls()).toHaveLength(0);
  });

  it("returns 502 when the CRM webhook answers non-OK, even with CRM_WEBHOOK_REQUIRED unset", async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url === "https://n8n.test/webhook/konative-intake"
        ? { ok: false, status: 500, text: async () => "boom" }
        : { ok: true, text: async () => "" },
    );
    const res = await post(bookingBody);
    expect(res.status).toBe(502);
    expect(brevoCalls()).toHaveLength(0);
  });

  it("returns 502 when the notification email fails", async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url === BREVO_URL
        ? { ok: false, status: 500, text: async () => "boom" }
        : { ok: true, text: async () => "" },
    );
    const res = await post(bookingBody);
    expect(res.status).toBe(502);
  });

  it("acknowledges non-creation events without touching the CRM or email", async () => {
    const res = await post({ triggerEvent: "BOOKING_CANCELLED", payload: bookingBody.payload });
    expect(res.status).toBe(200);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("returns 400 for a signed booking with no attendee email", async () => {
    const res = await post({
      triggerEvent: "BOOKING_CREATED",
      payload: { uid: "x1", attendees: [{ name: "No Email" }] },
    });
    expect(res.status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  describe("CAL_WEBHOOK_EVENT_SLUGS (TOL-3556)", () => {
    const withType = (type?: string) => ({ ...bookingBody, payload: { ...bookingBody.payload, ...(type ? { type } : {}) } });

    it("routes a listed event type", async () => {
      process.env.CAL_WEBHOOK_EVENT_SLUGS = "15min";
      const res = await post(withType("15min"));
      expect(res.status).toBe(200);
      expect(crmCalls()).toHaveLength(1);
      expect(brevoCalls()).toHaveLength(1);
    });

    it("ignores another venture's event type: 200, no opportunity, no email", async () => {
      process.env.CAL_WEBHOOK_EVENT_SLUGS = "15min";
      const res = await post(withType("tolowa-intro"));
      expect(res.status).toBe(200);
      expect((await res.json()).ignored).toContain("tolowa-intro");
      expect(crmCalls()).toHaveLength(0);
      expect(brevoCalls()).toHaveLength(0);
    });

    it("ignores a booking with no event type when a list is set", async () => {
      process.env.CAL_WEBHOOK_EVENT_SLUGS = "15min";
      const res = await post(withType());
      expect(res.status).toBe(200);
      expect(crmCalls()).toHaveLength(0);
    });

    it("routes every event type when the list is unset (current behaviour)", async () => {
      const res = await post(withType("tolowa-intro"));
      expect(res.status).toBe(200);
      expect(crmCalls()).toHaveLength(1);
    });
  });

  describe("PostHog booking capture (KON-44)", () => {
    const phCalls = () => mockFetch.mock.calls.filter(([url]) => String(url).includes("/capture/"));

    it("captures one PII-free booking event from a real signed BOOKING_CREATED", async () => {
      process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = ingestToken;
      const res = await post(bookingBody);
      expect(res.status).toBe(200);
      expect(phCalls()).toHaveLength(1);
      const body = JSON.parse(phCalls()[0][1].body);
      expect(body.event).toBe("booking");
      expect(body.api_key).toBe(ingestToken);
      expect(body.properties.source).toBe("cal_webhook");
      const serialized = JSON.stringify(body);
      for (const pii of ["Pat", "example.org", "Example Nation", "Tribal broadband", "abc123"]) {
        expect(serialized).not.toContain(pii);
      }
    });

    it("does not capture for a bad signature or when CRM forwarding fails", async () => {
      process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = ingestToken;
      await post(bookingBody, { signature: "bad" });
      expect(phCalls()).toHaveLength(0);
      mockFetch.mockReset();
      mockFetch.mockResolvedValue({ ok: false, status: 500, text: async () => "" });
      const res = await post(bookingBody);
      expect(res.status).toBe(502);
      expect(phCalls()).toHaveLength(0);
    });

    it("still returns 200 when PostHog capture throws", async () => {
      process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = ingestToken;
      mockFetch.mockImplementation(async (url: string) => {
        if (String(url).includes("/capture/")) throw new Error("down");
        return { ok: true, text: async () => "" };
      });
      const res = await post(bookingBody);
      expect(res.status).toBe(200);
      expect(phCalls()).toHaveLength(1);
    });

    it("logs a non-2xx PostHog response and still returns 200", async () => {
      process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = ingestToken;
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      mockFetch.mockImplementation(async (url: string) =>
        String(url).includes("/capture/") ? { ok: false, status: 503, text: async () => "" } : { ok: true, text: async () => "" },
      );
      const res = await post(bookingBody);
      expect(res.status).toBe(200);
      expect(errSpy).toHaveBeenCalledWith(expect.stringContaining("503"));
      errSpy.mockRestore();
    });

    it("tags env from the request host, not a hardcoded prod", async () => {
      process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = ingestToken;
      await post(bookingBody);
      expect(JSON.parse(phCalls()[0][1].body).properties.env).toBe("prod");
      mockFetch.mockClear();
      await post(bookingBody, { url: "https://konative-website-staging-abc.a.run.app/api/cal/webhook" });
      expect(JSON.parse(phCalls()[0][1].body).properties.env).toBe("preview");
    });
  });
});
