import { beforeEach, describe, expect, it, vi } from "vitest";

const rawRequest = vi.hoisted(() => vi.fn());
vi.mock("../miniprogram/utils/request", () => ({
  rawRequest: (...args: unknown[]) => rawRequest(...args),
}));

const storage: Record<string, unknown> = {};
vi.stubGlobal("wx", {
  getStorageSync: (key: string) => storage[key],
  setStorageSync: (key: string, value: unknown) => { storage[key] = value; },
  removeStorageSync: (key: string) => { delete storage[key]; },
  login: (options: { success: (res: { code: string }) => void }) => options.success({ code: "wx-code" }),
  reLaunch: vi.fn(),
});

import { bootstrap, clearSession, flushPendingRevocations, logout } from "../miniprogram/utils/auth";
import { STORAGE_KEYS } from "../miniprogram/utils/env";

beforeEach(() => {
  for (const key of Object.keys(storage)) delete storage[key];
  clearSession();
  for (const key of Object.keys(storage)) delete storage[key];
  rawRequest.mockReset();
});

describe("session recovery", () => {
  it("已有会话启动时先刷新，完成后才走快速路径", async () => {
    storage[STORAGE_KEYS.accessToken] = "old-access";
    storage[STORAGE_KEYS.refreshToken] = "old-refresh";
    storage[STORAGE_KEYS.user] = { id: "user-1", nickname: "User" };
    rawRequest.mockResolvedValue({
      statusCode: 200,
      data: { access_token: "new-access", refresh_token: "new-refresh" },
    });

    await expect(bootstrap()).resolves.toEqual({ ok: true });
    expect(rawRequest).toHaveBeenCalledTimes(1);
    expect(rawRequest.mock.calls[0][0]).toMatchObject({ url: "/api/oauth/token" });
    expect(storage[STORAGE_KEYS.accessToken]).toBe("new-access");
    expect(storage[STORAGE_KEYS.refreshToken]).toBe("new-refresh");

    await expect(bootstrap()).resolves.toEqual({ ok: true });
    expect(rawRequest).toHaveBeenCalledTimes(1);
  });

  it("撤销失败跨启动保留，重试成功后清理", async () => {
    storage[STORAGE_KEYS.accessToken] = "old-access";
    storage[STORAGE_KEYS.refreshToken] = "old-refresh";
    rawRequest.mockResolvedValue({ statusCode: 500, data: { error: "server_error" } });

    await expect(logout()).resolves.toBe(false);
    const pending = storage[STORAGE_KEYS.pendingRevocation] as { token: string }[];
    expect(pending[0].token).toBe("old-refresh");
    expect(storage[STORAGE_KEYS.accessToken]).toBeUndefined();
    expect(storage[STORAGE_KEYS.refreshToken]).toBeUndefined();

    rawRequest.mockResolvedValue({ statusCode: 200, data: {} });
    await expect(flushPendingRevocations()).resolves.toBe(true);
    expect(storage[STORAGE_KEYS.pendingRevocation]).toBeUndefined();
    expect(rawRequest.mock.calls.some((call) => call[0].url === "/api/oauth/revoke")).toBe(true);
  });
});
