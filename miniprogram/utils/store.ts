/**
 * 轻量数据缓存：减少首页/积分/会员/我的等 tab 页面的重复请求。
 *
 * - 按当前用户 id 隔离，切换账号不会复用旧缓存；
 * - 成功响应才写入缓存；
 * - 同一请求在途时复用 Promise；
 * - force=true 用于下拉刷新；
 * - 兑换成功后失效 points/gifts；规则/会员按 TTL 过期。
 */
import { api } from "./api";
import { getStoredUser } from "./auth";
import type { GiftsData, MembershipView, PointsOverview, PointsRules } from "./types";

const POINTS_TTL = 30_000;
const GIFTS_TTL = 30_000;
const MEMBERSHIP_TTL = 60_000;
const RULES_TTL = 60 * 60 * 1000;

interface CacheEntry<T> {
  userId: string;
  at: number;
  value: T;
}

interface InFlight {
  userId: string;
  promise: Promise<unknown>;
}

const caches = new Map<string, CacheEntry<unknown>>();
const inFlight = new Map<string, InFlight>();

function currentUserId(): string {
  return getStoredUser()?.id ?? "";
}

function cacheKey(key: string, userId: string): string {
  return `${userId}:${key}`;
}

async function cachedFetch<T>(
  key: string,
  ttl: number,
  force: boolean,
  fetcher: () => Promise<T>
): Promise<T> {
  const userId = currentUserId();
  // 会话尚未就绪时不缓存，避免匿名数据污染
  if (!userId) return fetcher();

  const scopedKey = cacheKey(key, userId);
  const entry = caches.get(scopedKey) as CacheEntry<T> | undefined;
  if (!force && entry && Date.now() - entry.at < ttl) return entry.value;

  const pending = inFlight.get(scopedKey);
  if (!force && pending && pending.userId === userId) {
    return pending.promise as Promise<T>;
  }

  const promise = fetcher()
    .then((value) => {
      if (currentUserId() === userId) {
        caches.set(scopedKey, { userId, at: Date.now(), value });
      }
      return value;
    })
    .finally(() => {
      if (inFlight.get(scopedKey)?.promise === promise) {
        inFlight.delete(scopedKey);
      }
    });

  inFlight.set(scopedKey, { userId, promise });
  return promise;
}

export function getPoints(force = false): Promise<PointsOverview> {
  return cachedFetch("points", POINTS_TTL, force, () => api.points());
}

export function getGifts(force = false): Promise<GiftsData> {
  return cachedFetch("gifts", GIFTS_TTL, force, () => api.gifts());
}

export function getMembership(force = false): Promise<MembershipView> {
  return cachedFetch("membership", MEMBERSHIP_TTL, force, () => api.membership());
}

export function getPointsRules(force = false): Promise<PointsRules> {
  return cachedFetch("rules", RULES_TTL, force, () => api.pointsRules());
}

export function invalidatePoints(): void {
  for (const key of caches.keys()) {
    if (key.endsWith(":points")) caches.delete(key);
  }
}

export function invalidateGifts(): void {
  for (const key of caches.keys()) {
    if (key.endsWith(":gifts")) caches.delete(key);
  }
}

export function invalidateMembership(): void {
  for (const key of caches.keys()) {
    if (key.endsWith(":membership")) caches.delete(key);
  }
}

export function invalidateAfterRedeem(): void {
  invalidatePoints();
  invalidateGifts();
}

export function clearStore(): void {
  caches.clear();
  inFlight.clear();
}
