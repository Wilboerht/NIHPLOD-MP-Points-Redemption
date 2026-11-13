import { beforeEach, describe, expect, it, vi } from "vitest";

const rawRequest = vi.hoisted(() => vi.fn());

vi.mock("../miniprogram/utils/request", () => ({
  rawRequest: (...args: unknown[]) => rawRequest(...args),
}));

vi.stubGlobal("wx", {
  getStorageSync: () => undefined,
  setStorageSync: () => undefined,
  removeStorageSync: () => undefined,
  login: (options: { success: (res: { code: string }) => void }) => options.success({ code: "c" }),
});

import { bind, isStaleBindTokenError, sendBindSmsCode } from "../miniprogram/utils/auth";

describe("wechat bind contract", () => {
  beforeEach(() => {
    rawRequest.mockReset();
  });

  it("sends allowAutoPassword for SMS binding", async () => {
    rawRequest.mockResolvedValue({
      statusCode: 200,
      data: { success: true, data: {} },
    });
    const result = await bind("bind-token", {
      phone: "13800138000",
      code: "123456",
      allowAutoPassword: true,
    });
    expect(result.kind).toBe("ok");
    expect(rawRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "/api/auth/wechat/bind",
        data: expect.objectContaining({
          bindToken: "bind-token",
          phone: "13800138000",
          code: "123456",
          allowAutoPassword: true,
        }),
      })
    );
  });

  it("returns server error code for stale bind tokens", async () => {
    rawRequest.mockResolvedValue({
      statusCode: 400,
      data: {
        success: false,
        error: { code: "INVALID_BIND_TOKEN", message: "绑定会话已失效" },
      },
    });
    const result = await sendBindSmsCode("13800138000", "stale");
    expect(result.ok).toBe(false);
    expect(result.code).toBe("INVALID_BIND_TOKEN");
    expect(isStaleBindTokenError(result.code)).toBe(true);
  });
});
