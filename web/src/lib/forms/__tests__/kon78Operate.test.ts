import { describe, it, expect, vi } from "vitest";

import { operate } from "../../../../scripts/kon-78-operate";

type Doc = Record<string, unknown> & { _id: string; _type: string };

// Both records KON-78 names; the script must delete each one, not migrate it.
const TEST_IDS = ["7x6OKojjtCcYlS1qOGvmN5", "T6YHTR900rG0LpHIWI47oM"];

function fakeSanity(seed: Doc[]) {
  const store = new Map(seed.map((d) => [d._id, d]));
  const count = (type: string, publicOnly: boolean) =>
    [...store.values()].filter((d) => d._type === type && !(publicOnly && d._id.includes("."))).length;
  const spies = {
    fetch: vi.fn(async (query: string, params: { type?: string }) =>
      query.startsWith("count") ? count(params.type as string, false) : [...store.values()],
    ),
    getDocuments: vi.fn(async (ids: string[]) => ids.map((id) => store.get(id) ?? null)),
    createIfNotExists: vi.fn(async (doc: Doc) => void (store.has(doc._id) || store.set(doc._id, doc))),
    delete: vi.fn(async (id: string) => void store.delete(id)),
  };
  return { store, spies, client: spies as never, publicCount: async (type: string) => count(type, true) };
}

const seed = (testMessage = "KON-65 TEST"): Doc[] => [
  { _id: TEST_IDS[0], _type: "contactInquiry", message: "KON-65 TEST" },
  { _id: TEST_IDS[1], _type: "contactInquiry", message: testMessage },
  { _id: "uvwxyzabcd0123456789EF", _type: "auditInquiry", email: "ann@example.com" },
  { _id: "abcdefghij0123456789AB", _type: "contactInquiry", email: "jane@example.com" },
  { _id: "klmnopqrst0123456789CD", _type: "newsletterSubscriber", email: "joe@example.com" },
];

const run = async (sanity: ReturnType<typeof fakeSanity>, apply: boolean) => {
  const lines: string[] = [];
  const ok = await operate(sanity.client, sanity.publicCount, { apply, log: (l) => lines.push(l) });
  return { ok, output: lines.join("\n") };
};

describe("KON-78 operate", () => {
  it("dry run previews the deletions and every move, and writes nothing", async () => {
    const sanity = fakeSanity(seed());
    const { ok, output } = await run(sanity, false);
    expect(ok).toBe(true);
    expect(output).toContain('{"contactInquiry":3,"auditInquiry":1,"newsletterSubscriber":1}');
    expect(output).toContain("test records that would be deleted: 2");
    expect(output).toContain("contactInquiry: 3 to move");
    expect(output).toContain("auditInquiry: 1 to move");
    expect(output).toContain("newsletterSubscriber: 1 to move");
    expect(sanity.spies.delete).not.toHaveBeenCalled();
    expect(sanity.spies.createIfNotExists).not.toHaveBeenCalled();
  });

  it("apply deletes both test records, moves the rest and passes", async () => {
    const sanity = fakeSanity(seed());
    const { ok, output } = await run(sanity, true);
    expect(ok).toBe(true);
    for (const id of TEST_IDS) expect(sanity.spies.delete).toHaveBeenCalledWith(id);
    expect([...sanity.store.keys()].sort()).toEqual([
      "private.auditInquiry.uvwxyzabcd0123456789EF",
      "private.contactInquiry.abcdefghij0123456789AB",
      "private.newsletterSubscriber.klmnopqrst0123456789CD",
    ]);
    expect(output).toContain('after, authenticated: {"contactInquiry":1,"auditInquiry":1,"newsletterSubscriber":1}');
    expect(output).toContain("PASS: public 0 (want 0), authenticated 3 (want 3)");
  });

  it("stops before any write if a listed record has no test marker", async () => {
    const sanity = fakeSanity(seed("a real enquiry"));
    const { ok } = await run(sanity, true);
    expect(ok).toBe(false);
    expect(sanity.spies.delete).not.toHaveBeenCalled();
    expect(sanity.spies.createIfNotExists).not.toHaveBeenCalled();
  });

  it("prints no ids or personal data, also when a move fails", async () => {
    const sanity = fakeSanity(seed());
    sanity.spies.createIfNotExists.mockRejectedValue(Object.assign(new Error("jane@example.com"), { statusCode: 403 }));
    const { ok, output } = await run(sanity, true);
    expect(ok).toBe(false);
    expect(output).toContain("FAILED <id>: request error 403");
    expect(output).not.toMatch(/abcdefghij|klmnopqrst|uvwxyzabcd|7x6OKojj|T6YHTR|example\.com/);
  });
});
