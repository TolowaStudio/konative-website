import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  assertNotSuppressed,
  createTwentySuppressionChecker,
  isSuppressedPerson,
  JULY_2026_BULK_NOTE_TITLE,
  normalizeEmail,
} from "@/lib/outreach/suppression";
import { sendOutreachEmail } from "@/lib/outreach/mailgun";

const env = { TWENTY_API_TOKEN: "t", TWENTY_API_URL: "https://twenty.test" };

function twentyBody(nodes: unknown[], noteEdges: unknown[] = []) {
  return {
    data: {
      people: { edges: nodes.map((node) => ({ node })), pageInfo: { hasNextPage: false } },
      notes: { edges: noteEdges, pageInfo: { hasNextPage: false } },
    },
  };
}

function twentyReturning(nodes: unknown[], noteEdges: unknown[] = []) {
  return vi.fn(async () => new Response(JSON.stringify(twentyBody(nodes, noteEdges)), { status: 200 }));
}

function julyNote(email: string) {
  return {
    node: {
      noteTargets: {
        edges: [{ node: { targetPerson: { emails: { primaryEmail: email, additionalEmails: [] } } } }],
      },
    },
  };
}

describe("suppression", () => {
  it("normalizes display-name addresses", () => {
    expect(normalizeEmail(" Foo <Bar@Example.COM> ")).toBe("bar@example.com");
  });

  it("flags do-not-contact, opt-outs, the legacy queue, and unmailable bounces", () => {
    expect(isSuppressedPerson({ doNotContact: true })).toBe(true);
    expect(isSuppressedPerson({ outreachStatus: "opted_out" })).toBe(true);
    expect(isSuppressedPerson({ outreachStatus: "QUEUED" })).toBe(true);
    expect(isSuppressedPerson({ outreachStatus: "BOUNCED" })).toBe(true);
    expect(isSuppressedPerson({ mailable: false, outreachStatus: "NOT_CONTACTED" })).toBe(true);
    expect(isSuppressedPerson({ mailable: true, outreachStatus: "NOT_CONTACTED" })).toBe(false);
    expect(isSuppressedPerson({ outreachStatus: "APPROVED" })).toBe(false);
  });

  it("blocks a suppressed test address", async () => {
    const fetchImpl = twentyReturning([
      { emails: { primaryEmail: "Bounced@Example.com", additionalEmails: [] }, doNotContact: false, outreachStatus: "BOUNCED" },
      { emails: { primaryEmail: "ok@example.com" }, doNotContact: false, outreachStatus: "APPROVED" },
    ]);
    const checker = createTwentySuppressionChecker({ fetchImpl, env });
    const r = await assertNotSuppressed(["bounced@example.com", "ok@example.com"], checker);
    expect(r).toEqual({ ok: false, reason: "suppressed", blocked: ["bounced@example.com"] });
  });

  it("blocks an address that is suppressed only via additionalEmails", async () => {
    const fetchImpl = twentyReturning([
      { emails: { primaryEmail: "ok@example.com", additionalEmails: ["Dnc@Example.com"] }, doNotContact: true },
    ]);
    const checker = createTwentySuppressionChecker({ fetchImpl, env });
    const r = await assertNotSuppressed("dnc@example.com", checker);
    expect(r).toEqual({ ok: false, reason: "suppressed", blocked: ["dnc@example.com"] });
  });

  it("follows pagination", async () => {
    const page = (node: unknown, next: string | null) =>
      new Response(JSON.stringify({ data: { people: { edges: [{ node }], pageInfo: { hasNextPage: !!next, endCursor: next } } } }));
    const emptyNotes = new Response(
      JSON.stringify({ data: { notes: { edges: [], pageInfo: { hasNextPage: false } } } }),
    );
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(page({ emails: { primaryEmail: "a@x.com" }, doNotContact: true }, "c1"))
      .mockResolvedValueOnce(page({ emails: { primaryEmail: "b@x.com" }, doNotContact: true }, null))
      .mockResolvedValueOnce(emptyNotes);
    const checker = createTwentySuppressionChecker({ fetchImpl, env });
    const r = await assertNotSuppressed(["b@x.com"], checker);
    expect(r).toEqual({ ok: false, reason: "suppressed", blocked: ["b@x.com"] });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    const secondBody = JSON.parse((fetchImpl.mock.calls[1] as unknown as [string, { body: string }])[1].body);
    expect(secondBody.query).toContain('after: "c1"');
  });

  it("blocks a suppressed address hidden in a comma-joined recipient string", async () => {
    const fetchImpl = twentyReturning([{ emails: { primaryEmail: "dnc@example.com" }, doNotContact: true }]);
    const checker = createTwentySuppressionChecker({ fetchImpl, env });
    const r = await assertNotSuppressed("ok@example.com, Dnc <dnc@example.com>", checker);
    expect(r).toEqual({ ok: false, reason: "suppressed", blocked: ["dnc@example.com"] });
  });

  it("blocks a July 2026 bulk recipient recorded on the Twenty note", async () => {
    const fetchImpl = twentyReturning([], [julyNote("Bulk@Example.com")]);
    const checker = createTwentySuppressionChecker({ fetchImpl, env });
    const r = await assertNotSuppressed("bulk@example.com", checker);
    expect(r).toEqual({ ok: false, reason: "suppressed", blocked: ["bulk@example.com"] });
  });

  it("fails closed when a July 2026 note target has no address", async () => {
    const fetchImpl = twentyReturning([], [
      { node: { noteTargets: { edges: [{ node: { targetPerson: null } }] } } },
    ]);
    const checker = createTwentySuppressionChecker({ fetchImpl, env });
    expect((await assertNotSuppressed("a@b.com", checker)).ok).toBe(false);
  });

  it("asks Twenty for live suppression fields, not the retired DNC and BOUNCED enums", async () => {
    const fetchImpl = twentyReturning([]);
    const checker = createTwentySuppressionChecker({ fetchImpl, env });
    await assertNotSuppressed("ok@example.com", checker);
    const queries = fetchImpl.mock.calls.map((call) => JSON.parse((call as [string, { body: string }])[1].body).query as string);
    const peopleQuery = queries.find((q) => q.includes("people("));
    const notesQuery = queries.find((q) => q.includes("notes("));
    expect(peopleQuery).toContain("doNotContact: { eq: true }");
    expect(peopleQuery).toContain("mailable: { eq: false }");
    expect(peopleQuery).toContain("OPTED_OUT");
    expect(peopleQuery).toContain("QUEUED");
    expect(peopleQuery).not.toContain("BOUNCED");
    expect(peopleQuery).not.toContain("DNC");
    expect(notesQuery).toContain(JULY_2026_BULK_NOTE_TITLE);
    expect(notesQuery).toContain("targetPerson");
  });

  it("clears addresses that are not suppressed", async () => {
    const checker = createTwentySuppressionChecker({ fetchImpl: twentyReturning([]), env });
    expect(await assertNotSuppressed("ok@example.com", checker)).toEqual({ ok: true });
  });

  it("fails closed when Twenty is unconfigured, down, or errors", async () => {
    const none = createTwentySuppressionChecker({ env: {} });
    expect((await assertNotSuppressed("a@b.com", none)).ok).toBe(false);
    const down = createTwentySuppressionChecker({ fetchImpl: vi.fn(async () => { throw new Error("x"); }), env });
    expect(await assertNotSuppressed("a@b.com", down)).toEqual({ ok: false, reason: "suppression-source-unreachable" });
    const err = createTwentySuppressionChecker({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({ errors: [{}] }), { status: 200 })),
      env,
    });
    expect((await assertNotSuppressed("a@b.com", err)).ok).toBe(false);
  });
});

describe("sendOutreachEmail calls the shared check", () => {
  beforeEach(() => {
    process.env.MAILGUN_API_KEY = "k";
    process.env.MAILGUN_DOMAIN = "mg.konative.com";
    vi.restoreAllMocks();
  });

  it("never reaches Mailgun for a suppressed address", async () => {
    const mailgunFetch = vi.fn();
    vi.stubGlobal("fetch", mailgunFetch);
    const result = await sendOutreachEmail(
      { to: "dnc@example.com", subject: "s", html: "<p>h</p>" },
      { suppression: async () => ({ ok: true, blocked: ["dnc@example.com"] }) },
    );
    expect(result).toMatchObject({ ok: false, reason: "suppressed", blocked: ["dnc@example.com"] });
    expect(mailgunFetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("K-12 blocks a July 2026 bulk address before Mailgun", async () => {
    process.env.TWENTY_API_TOKEN = "t";
    process.env.TWENTY_API_URL = "https://twenty.test";
    const fetchImpl = vi.fn(async (url: string) => {
      if (String(url).includes("twenty.test")) {
        return new Response(JSON.stringify(twentyBody([], [julyNote("july-bulk@example.com")])));
      }
      throw new Error("mailgun should not be called");
    });
    vi.stubGlobal("fetch", fetchImpl);
    try {
      const result = await sendOutreachEmail({ to: "july-bulk@example.com", subject: "s", html: "<p>h</p>" });
      expect(result).toMatchObject({ ok: false, reason: "suppressed", blocked: ["july-bulk@example.com"] });
      expect(fetchImpl.mock.calls.some((call) => String(call[0]).includes("mailgun"))).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      delete process.env.TWENTY_API_TOKEN;
      delete process.env.TWENTY_API_URL;
    }
  });

  it("does not send when the suppression source is down", async () => {
    const mailgunFetch = vi.fn();
    vi.stubGlobal("fetch", mailgunFetch);
    const result = await sendOutreachEmail(
      { to: "a@example.com", subject: "s", html: "<p>h</p>" },
      { suppression: async () => ({ ok: false, reason: "suppression-source-unreachable" }) },
    );
    expect(result.ok).toBe(false);
    expect(mailgunFetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
