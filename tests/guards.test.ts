import { describe, expect, it } from "vitest";
import { asArray, asRecord } from "../miniprogram/utils/guards";

describe("guards", () => {
  it("returns arrays only for arrays", () => {
    expect(asArray([1])).toEqual([1]);
    expect(asArray(null)).toEqual([]);
    expect(asArray({})).toEqual([]);
  });

  it("returns plain objects only for objects", () => {
    expect(asRecord<{ a: number }>({ a: 1 })).toEqual({ a: 1 });
    expect(asRecord([])).toBeNull();
    expect(asRecord("x")).toBeNull();
  });
});
