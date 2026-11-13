/**
 * 提交幂等键管理。
 *
 * 服务端 redeem/spent 的 requestId 幂等是永久的，且不比较后续 payload；
 * 因此客户端按“用户 + 业务 scope”持久化 key，直到收到明确成功响应才清除，
 * 网络失败/401/业务错误都保留，避免重试产生重复扣分或重复申请。
 */
import { getStoredUser } from "./auth";
import { genRequestId } from "./format";

const KEY_PREFIX = "nihplod_points_request_id:";

function storageKey(scope: string): string {
  const userId = getStoredUser()?.id ?? "anon";
  return `${KEY_PREFIX}${userId}:${scope}`;
}

export function getOrCreateRequestId(scope: string): string {
  const key = storageKey(scope);
  try {
    const existing = wx.getStorageSync(key) as string | undefined;
    if (typeof existing === "string" && existing) return existing;
  } catch {
    // 存储异常时退化为页面内存 key
  }
  const created = genRequestId();
  try {
    wx.setStorageSync(key, created);
  } catch {
    // 忽略存储异常，调用方仍可复用本次返回值
  }
  return created;
}

export function hasRequestId(scope: string): boolean {
  try {
    const existing = wx.getStorageSync(storageKey(scope)) as string | undefined;
    return typeof existing === "string" && Boolean(existing);
  } catch {
    return false;
  }
}

export function clearRequestId(scope: string): void {
  try {
    wx.removeStorageSync(storageKey(scope));
  } catch {
    // 忽略存储异常
  }
}
