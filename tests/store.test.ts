import { beforeEach, describe, expect, it, vi } from "vitest";

const apiMock = vi.hoisted(() => ({
  points: vi.fn(),
  gifts: vi.fn(),
  membership: vi.fn(),
  pointsRules: vi.fn(),
}));

vi.mock("../miniprogram/utils/api", () => ({ api: apiMock }));

const storage = new Map<string, unknown>();
vi.stubGlobal("wx", {
  getStorageSync: (key: string) => storage.get(key),
  setStorageSync: (key: string, value: unknown) => storage.set(key, value),
  removeStorageSync: (key: string) => storage.delete(key),
});

import { clearStore, getPoints, invalidatePoints } from "../miniprogram/utils/store";

const points = {
  available: 100,
  frozen: 0,
  nextReleaseAt: null,
  expiringSoon: null,
  recent: [],
};

describe("store", () => {
  beforeEach(() => {
    clearStore();
    storage.clear();
    storage.set("nihplod_points_user", { id: "user-1", nickname: null, avatar: null });
    apiMock.points.mockReset();
    apiMock.points.mockResolvedValue(points);
  });

  it("deduplicates in-flight and caches successful points", async () => {
    const [a, b] = await Promise.all([getPoints(), getPoints()]);
    expect(a).toEqual(points);
    expect(b).toEqual(points);
    expect(apiMock.points).toHaveBeenCalledTimes(1);

    await getPoints();
    expect(apiMock.points).toHaveBeenCalledTimes(1);

    await getPoints(true);
    expect(apiMock.points).toHaveBeenCalledTimes(2);
  });

  it("invalidates points cache", async () => {
    await getPoints();
    invalidatePoints();
    await getPoints();
    expect(apiMock.points).toHaveBeenCalledTimes(2);
  });

  it("does not reuse cache across users", async () => {
    await getPoints();
    storage.set("nihplod_points_user", { id: "user-2", nickname: null, avatar: null });
    await getPoints();
    expect(apiMock.points).toHaveBeenCalledTimes(2);
  });
});
