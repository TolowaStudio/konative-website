import { describe, it, expect, vi } from "vitest";

import { operate } from "../../../../scripts/kon-78-operate";

type Doc = Record<string, unknown> & { _id: string; _type: string };

const TEST_ID = "7x6OKojjtCcYlS1qOGvmN5";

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
  { _id: TEST_ID, _type: "contactInquiry", message: testMessage },
  { _id: "abcdefghij0123456789AB", _type: "contactInquiry", email: "jane@example.com" },
  { _id: "klmnopqrst0123456789CD", _type: "newsletterSubscriber", email: "joe@example.com" },
];

const run = async (sanity: ReturnType<typeof fakeSanity>, apply: boolean) => {
  const lines: string[] = [];
  const ok = await operate(sanity.client, sanity.publicCount, { apply, log: (l) => lines.push(l) });
  return { ok, output: lines.join("\n") };
};

describe("KON-78 operate", () => {
  it("dry run writes nothing", async () => {
    const sanity = fakeSanity(seed());
    const { ok } = await run(sanity, false);
    expect(ok).toBe(true);
    expect(sanity.spies.delete).not.toHaveBeenCalled();
    expect(sanity.spies.createIfNotExists).not.toHaveBeenCalled();
  });

  it("apply deletes the test record, moves the rest and passes", async () => {
    const sanity = fakeSanity(seed());
    const { ok, output } = await run(sanity, true);
    expect(ok).toBe(true);
    expect([...sanity.store.keys()].sort()).toEqual([
      "private.contactInquiry.abcdefghij0123456789AB",
      "private.newsletterSubscriber.klmnopqrst0123456789CD",
    ]);
    expect(output).toContain("PASS: public 0 (want 0), authenticated 2 (want 2)");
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
    expect(output).not.toMatch(/abcdefghij|klmnopqrst|7x6OKojj|example\.com/);
  });
});
