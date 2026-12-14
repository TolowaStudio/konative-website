import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { evaluateInquiryAutoReply, isAutoReplyEnabled } from "@/lib/forms/autoReply";
import { checkTwentySuppression } from "@/lib/newsletter/suppression";
import { sendOutreachEmail } from "@/lib/outreach/mailgun";
import { assertNotSuppressed, createTwentySuppressionChecker, JULY_2026_BULK_NOTE_TITLE } from "@/lib/outreach/suppression";
import { isCampaignSendEnabled } from "../../../../scripts/ntia-outreach-send";

const DNC = "k09-suppression-test@example.com";
const JULY = "k09-july-bulk-test@example.com";

function twentyResponse(query: string): Response {
  if (query.includes("notes(")) {
    return Response.json({
      data: {
        notes: {
          edges: [
            {
              node: {
                noteTargets: {
                  edges: [
                    {
                      node: {
                        targetPerson: {
                          emails: { primaryEmail: JULY, additionalEmails: [] },
                        },
                      },
                    },
                  ],
                },
              },
            },
          ],
          pageInfo: { hasNextPage: false },
        },
      },
    });
  }
  return Response.json({
    data: {
      people: {
        edges: [
          {
            node: {
              emails: { primaryEmail: DNC, additionalEmails: [] },
              doNotContact: true,
              mailable: true,
              outreachStatus: "NOT_CONTACTED",
            },
          },
        ],
        pageInfo: { hasNextPage: false },
      },
    },
  });
}

function stubTwenty() {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes("api.mailgun.net")) {
      throw new Error("mailgun should not be called");
    }
    const query = JSON.parse(String(init?.body)).query as string;
    return twentyResponse(query);
  });
}

const envKeys = [
  "INQUIRY_AUTO_REPLY_ENABLED",
  "POSTAL_ADDRESS",
  "AUTO_REPLY_UNSUBSCRIBE_URL",
  "TWENTY_API_TOKEN",
  "TWENTY_API_URL",
  "MAILGUN_API_KEY",
  "MAILGUN_DOMAIN",
  "KONATIVE_CAMPAIGN_SEND_ENABLED",
] as const;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("K-09 send paths", () => {
  it("leaves K-10 and K-12 flags off", () => {
    expect(isAutoReplyEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isCampaignSendEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isCampaignSendEnabled({ KONATIVE_CAMPAIGN_SEND_ENABLED: "false" } as NodeJS.ProcessEnv)).toBe(false);
    const tribal = readFileSync(path.resolve(process.cwd(), "scripts/tribal-outreach-send.ts"), "utf8");
    expect(tribal).toContain("ALLOW_TRIBAL_OUTREACH_LIVE === 'true'");
    expect(tribal.indexOf("await assertNotSuppressed(")).toBeGreaterThan(0);
    expect(tribal.indexOf("await assertNotSuppressed(")).toBeLessThan(tribal.lastIndexOf("await sendResendEmail("));
  });

  it("K-10 blocks the do-not-contact proof address through the shared check", async () => {
    const prev = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    process.env.INQUIRY_AUTO_REPLY_ENABLED = "true";
    process.env.POSTAL_ADDRESS = "1 Test St, Seattle, WA 98101";
    process.env.AUTO_REPLY_UNSUBSCRIBE_URL = "https://konative.com/unsub?t=x";
    process.env.TWENTY_API_TOKEN = "t";
    process.env.TWENTY_API_URL = "https://twenty.test";
    vi.stubGlobal("fetch", stubTwenty());
    try {
      await expect(evaluateInquiryAutoReply({ name: "Proof", email: DNC })).resolves.toEqual({
        send: false,
        reason: "suppressed",
      });
    } finally {
      for (const key of envKeys) {
        const value = prev[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("K-11 blocks the July proof address through the shared check", async () => {
    const prevToken = process.env.TWENTY_API_TOKEN;
    const prevUrl = process.env.TWENTY_API_URL;
    process.env.TWENTY_API_TOKEN = "t";
    process.env.TWENTY_API_URL = "https://twenty.test";
    vi.stubGlobal("fetch", stubTwenty());
    try {
      await expect(checkTwentySuppression(JULY)).resolves.toEqual({ suppressed: true, reason: "listed" });
    } finally {
      if (prevToken === undefined) delete process.env.TWENTY_API_TOKEN;
      else process.env.TWENTY_API_TOKEN = prevToken;
      if (prevUrl === undefined) delete process.env.TWENTY_API_URL;
      else process.env.TWENTY_API_URL = prevUrl;
    }
  });

  it("K-12 blocks the proof addresses before Mailgun", async () => {
    const prev = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    process.env.MAILGUN_API_KEY = "k";
    process.env.MAILGUN_DOMAIN = "mg.konative.com";
    process.env.TWENTY_API_TOKEN = "t";
    process.env.TWENTY_API_URL = "https://twenty.test";
    const fetchImpl = stubTwenty();
    vi.stubGlobal("fetch", fetchImpl);
    try {
      await expect(
        sendOutreachEmail({ to: DNC, subject: "s", html: "<p>h</p>" }),
      ).resolves.toMatchObject({ ok: false, reason: "suppressed", blocked: [DNC] });
      await expect(
        sendOutreachEmail({ to: "K09-July-Bulk-Test@example.com", subject: "s", html: "<p>h</p>" }),
      ).resolves.toMatchObject({ ok: false, reason: "suppressed", blocked: [JULY] });
      expect(fetchImpl.mock.calls.some((call) => String(call[0]).includes("api.mailgun.net"))).toBe(false);
    } finally {
      for (const key of envKeys) {
        const value = prev[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("a TOL-3553 fixture written by the sync is blocked by the shared check", async () => {
    const writer = await import("../../../../../scripts/konative-twenty-suppression-sync.mjs");
    const fixtureEmails = ["tol3553-fixture-a@example.com", "tol3553-fixture-b@example.com"];
    const records = writer.validateRecords({
      records: fixtureEmails.map((email) => ({ email, kind: "july-2026-bulk", source: "tol-3553" })),
    });
    const { planned } = writer.planSuppression(records, new Map(), new Set());
    const peopleById = new Map<string, string>();
    const noteEdges: unknown[] = [];
    let personCount = 0;
    const writeFetch = async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { query: string; variables: { data: Record<string, unknown> } };
      const query = body.query;
      if (query.includes("createPerson")) {
        personCount += 1;
        const id = `person-${personCount}`;
        const emails = body.variables.data.emails as { primaryEmail: string };
        peopleById.set(id, emails.primaryEmail);
        return Response.json({ data: { createPerson: { id } } });
      }
      if (query.includes("createNoteTarget")) {
        const email = peopleById.get(String(body.variables.data.targetPersonId));
        expect(email).toBeTruthy();
        noteEdges.push({
          node: {
            noteTargets: {
              edges: [{ node: { targetPerson: { emails: { primaryEmail: email, additionalEmails: [] } } } }],
            },
          },
        });
        return Response.json({ data: { createNoteTarget: { id: `target-${personCount}` } } });
      }
      if (query.includes("createNote")) {
        expect(body.variables.data.title).toBe(JULY_2026_BULK_NOTE_TITLE);
        expect(body.variables.data.title).toBe(writer.JULY_2026_BULK_NOTE_TITLE);
        return Response.json({ data: { createNote: { id: `note-${personCount}` } } });
      }
      throw new Error(`unexpected mutation ${query.slice(0, 80)}`);
    };
    await writer.applyPlan(
      { TWENTY_API_URL: "https://crm.example", TWENTY_API_TOKEN: "t" },
      planned,
      writeFetch,
    );
    expect(noteEdges).toHaveLength(fixtureEmails.length);

    const queries: string[] = [];
    const checker = createTwentySuppressionChecker({
      fetchImpl: async (_url: string, init?: RequestInit) => {
        const query = JSON.parse(String(init?.body)).query as string;
        queries.push(query);
        if (query.includes("notes(")) {
          return Response.json({ data: { notes: { edges: noteEdges, pageInfo: { hasNextPage: false } } } });
        }
        return Response.json({ data: { people: { edges: [], pageInfo: { hasNextPage: false } } } });
      },
      env: { TWENTY_API_TOKEN: "t", TWENTY_API_URL: "https://twenty.test" },
    });
    await expect(assertNotSuppressed(fixtureEmails, checker)).resolves.toEqual({
      ok: false,
      reason: "suppressed",
      blocked: fixtureEmails,
    });
    await expect(assertNotSuppressed("not-in-cohort@example.com", checker)).resolves.toEqual({ ok: true });
    expect(queries.some((query) => query.includes("notes(") && query.includes(JULY_2026_BULK_NOTE_TITLE))).toBe(true);
  });
});
