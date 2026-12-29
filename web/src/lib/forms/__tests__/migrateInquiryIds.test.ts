import { describe, it, expect, vi } from "vitest";

import { migrateInquiryIds } from "../../../../scripts/migrate-inquiry-ids";

type Doc = Record<string, unknown> & { _id: string; _type: string };

function fakeClient(seed: Doc[], { corruptCopy = false } = {}) {
  const store = new Map(seed.map((d) => [d._id, d]));
  const client = {
    fetch: vi.fn(async () => [...store.values()]),
    createIfNotExists: vi.fn(async (doc: Doc) => {
      if (!store.has(doc._id)) store.set(doc._id, corruptCopy ? { ...doc, email: "" } : doc);
    }),
    getDocuments: vi.fn(async (ids: string[]) => ids.map((id) => store.get(id) ?? null)),
    delete: vi.fn(async (id: string) => void store.delete(id)),
  };
  return { store, client: client as never, spies: client };
}

const seed = (): Doc[] => [
  { _id: "abc", _type: "contactInquiry", _rev: "1", email: "jane@example.com", name: "Jane Doe" },
  { _id: "drafts.abc", _type: "contactInquiry", email: "jane@example.com" },
  { _id: "def", _type: "newsletterSubscriber", email: "joe@example.com" },
  { _id: "private.auditInquiry.ghi", _type: "auditInquiry", email: "ann@example.com" },
];

describe("migrateInquiryIds", () => {
  it("dry run writes nothing and prints no personal data", async () => {
    const { client, spies } = fakeClient(seed());
    const lines: string[] = [];
    const result = await migrateInquiryIds(client, { apply: false, log: (l) => lines.push(l) });
    expect(result).toEqual({ found: 3, moved: 0, failed: 0 });
    expect(spies.createIfNotExists).not.toHaveBeenCalled();
    expect(spies.delete).not.toHaveBeenCalled();
    expect(lines.join("\n")).not.toMatch(/example\.com|Jane|Joe|Ann/);
  });

  it("apply leaves every record, drafts included, on a private id", async () => {
    const { client, store } = fakeClient(seed());
    const result = await migrateInquiryIds(client, { apply: true, log: () => {} });
    expect(result).toEqual({ found: 3, moved: 3, failed: 0 });
    expect([...store.keys()].sort()).toEqual([
      "drafts.private.contactInquiry.abc",
      "private.auditInquiry.ghi",
      "private.contactInquiry.abc",
      "private.newsletterSubscriber.def",
    ]);
    expect(store.get("private.contactInquiry.abc")).toMatchObject({ name: "Jane Doe" });
  });

  it("keeps the original when the copy does not match", async () => {
    const { client, store, spies } = fakeClient(seed(), { corruptCopy: true });
    const result = await migrateInquiryIds(client, { apply: true, log: () => {} });
    expect(result).toEqual({ found: 3, moved: 0, failed: 3 });
    expect(spies.delete).not.toHaveBeenCalled();
    expect(store.has("abc")).toBe(true);
  });
});
