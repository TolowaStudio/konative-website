import { describe, expect, it } from "vitest";
import { toCount } from "../count";

describe("toCount", () => {
  it("accepts numbers and numeric strings (node-postgres returns COUNT(*) as a string)", () => {
    expect(toCount(7)).toBe(7);
    expect(toCount("0")).toBe(0);
    expect(toCount("42")).toBe(42);
  });

  it("turns the string '0' into a falsy number so an emptiness check cannot be fooled", () => {
    expect(!toCount("0")).toBe(true);
  });

  it.each([[null], [undefined], [""], ["abc"], [NaN]])("rejects %s instead of reading it as zero", (v) => {
    expect(() => toCount(v)).toThrow(/numeric count/);
  });
});
