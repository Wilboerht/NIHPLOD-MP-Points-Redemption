import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, unknown>();

vi.stubGlobal("wx", {
  getStorageSync: (key: string) => storage.get(key),
  setStorageSync: (key: string, value: unknown) => storage.set(key, value),
  removeStorageSync: (key: string) => storage.delete(key),
});

import { clearRequestId, getOrCreateRequestId, hasRequestId } from "../miniprogram/utils/idempotency";

describe("idempotency request ids", () => {
  beforeEach(() => {
    storage.clear();
    storage.set("nihplod_points_user", { id: "user-1", nickname: null, avatar: null });
  });

  it("keeps the same key until explicitly cleared", () => {
    const first = getOrCreateRequestId("redeem:gift-1");
    const second = getOrCreateRequestId("redeem:gift-1");
    expect(second).toBe(first);
    expect(hasRequestId("redeem:gift-1")).toBe(true);

    clearRequestId("redeem:gift-1");
    expect(hasRequestId("redeem:gift-1")).toBe(false);
    expect(getOrCreateRequestId("redeem:gift-1")).not.toBe(first);
  });

  it("scopes keys by user", () => {
    const first = getOrCreateRequestId("redeem:gift-1");
    storage.set("nihplod_points_user", { id: "user-2", nickname: null, avatar: null });
    expect(getOrCreateRequestId("redeem:gift-1")).not.toBe(first);
  });
});
