/**
 * 登录 / 绑定 / 会话管理
 *
 * 流程：wx.login → POST /api/auth/wechat/miniprogram-login（clientId=wechat-mp-points）
 * - 已绑定：直接得到 OAuth 双 Token（有效期由服务端客户端配置决定）
 * - 未绑定：返回 bindToken → 登录页引导「一键手机号」或短信验证码绑定
 */
import { rawRequest } from "./request";
import { MP_CLIENT_ID, STORAGE_KEYS } from "./env";
import { clearTransientCache } from "./cache";
import type { MpLoginUser, MpUser } from "./types";

declare const require: (id: string) => unknown;

interface LoginResponseData {
  needBinding: boolean;
  bindToken?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresIn?: number;
  user?: MpLoginUser;
}

/** 页面会话检查结果：明确区分“需要登录”和“网络/登录失败” */
export type SessionResult =
  | { ok: true }
  | { ok: false; reason: "need-login" | "error"; message?: string };

type ApiEnvelope<T> = {
  success?: boolean;
  data?: T;
  error?: { code?: string; message?: string };
};

export type LoginOutcome =
  | { kind: "ok" }
  | { kind: "need-binding"; bindToken: string }
  | { kind: "failed"; message: string; code?: string };

/** 绑定结果：不会出现 need-binding（bindToken 已由登录流程持有） */
export type BindOutcome =
  | { kind: "ok" }
  /** 绑定已完成（bindToken 已被服务端消费）但换发登录会话失败，可重试登录（无需再绑定） */
  | { kind: "bound-login-failed"; message: string }
  | { kind: "failed"; message: string; code?: string };

/** 绑定令牌失效类错误码：需重新静默登录换取新 bindToken 后再继续 */
export const STALE_BIND_TOKEN_CODES = [
  "BIND_TOKEN_EXPIRED",
  "INVALID_BIND_TOKEN",
  "BIND_TOKEN_USED",
] as const;

export function isStaleBindTokenError(code: string | undefined): boolean {
  return Boolean(code && (STALE_BIND_TOKEN_CODES as readonly string[]).includes(code));
}

// ============================================
// 本地会话存取
// ============================================

export function getAccessToken(): string {
  return (wx.getStorageSync(STORAGE_KEYS.accessToken) as string | undefined) ?? "";
}

export function getRefreshToken(): string {
  return (wx.getStorageSync(STORAGE_KEYS.refreshToken) as string | undefined) ?? "";
}

let consentRedirecting = false;

/** 隐私政策更新/未同意时，统一回到登录页的“重新同意”模式。 */
export function redirectToConsent(): void {
  if (consentRedirecting) return;
  try {
    const pages = typeof getCurrentPages === "function" ? getCurrentPages() : [];
    const top = pages.length ? pages[pages.length - 1] : null;
    if (top && top.route === "pages/login/login") return;
  } catch {
    // 忽略页面栈异常，继续跳转
  }
  consentRedirecting = true;
  wx.reLaunch({
    url: "/pages/login/login?consent=1",
    complete: () => {
      setTimeout(() => {
        consentRedirecting = false;
      }, 1000);
    },
  });
}

export async function recordPrivacyConsent(): Promise<boolean> {
  let accessToken = getAccessToken();
  if (!accessToken) {
    const outcome = await login();
    if (outcome.kind !== "ok") return false;
    accessToken = getAccessToken();
    if (!accessToken) return false;
  }

  const send = () =>
    rawRequest({
      url: "/api/oauth/consent",
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      data: { privacy: true, terms: true, marketing: false },
    });

  try {
    let res = await send();
    if (res.statusCode === 401) {
      const refresh = await refreshAccessTokenOnce();
      if (refresh !== "ok") {
        const outcome = await login();
        if (outcome.kind !== "ok") return false;
        accessToken = getAccessToken();
        if (!accessToken) return false;
      } else {
        accessToken = getAccessToken();
        if (!accessToken) return false;
      }
      res = await send();
    }
    const body = (res.data ?? {}) as { success?: boolean };
    return res.statusCode >= 200 && res.statusCode < 300 && body.success !== false;
  } catch {
    return false;
  }
}

export function getStoredUser(): MpUser | null {
  const user = wx.getStorageSync(STORAGE_KEYS.user) as
    | (MpUser & { phone?: unknown; phoneNumber?: unknown })
    | undefined;
  if (!user || !user.id) return null;
  if ("phone" in user || "phoneNumber" in user) {
    const sanitized: MpUser = {
      id: user.id,
      nickname: user.nickname ?? null,
      avatar: user.avatar ?? null,
    };
    wx.setStorageSync(STORAGE_KEYS.user, sanitized);
    return sanitized;
  }
  return user;
}

/** 资料编辑成功后同步本地缓存的用户资料（昵称/头像），供「我的」页展示 */
export function updateStoredUser(patch: Partial<MpUser>): void {
  const current = getStoredUser();
  if (!current) return;
  const merged = { ...current, ...patch };
  // 仅持久化最小资料，兼容清理旧版本可能残留的完整手机号
  wx.setStorageSync(STORAGE_KEYS.user, {
    id: merged.id,
    nickname: merged.nickname,
    avatar: merged.avatar,
  });
}

export function hasSession(): boolean {
  return Boolean(getAccessToken() || getRefreshToken());
}

let sessionEpoch = 0;
let cachedNeedLogin = false;

function saveSession(
  data: { accessToken: string; refreshToken: string; user?: MpLoginUser },
  expectedEpoch: number
): boolean {
  if (expectedEpoch !== sessionEpoch) return false;

  // 切换账号时使旧账号的在途请求失效，并清理上一账号的页面缓存
  const previousUser = getStoredUser();
  if (data.user && previousUser && previousUser.id !== data.user.id) {
    const previousRefresh = getRefreshToken();
    if (previousRefresh) queueRevocation(previousRefresh);
    sessionEpoch += 1;
    clearTransientCache();
    void flushPendingRevocations();
  }
  wx.setStorageSync(STORAGE_KEYS.accessToken, data.accessToken);
  wx.setStorageSync(STORAGE_KEYS.refreshToken, data.refreshToken);
  if (data.user) {
    // 数据最小化：完整手机号只用于登录响应，不写入本地存储
    const storedUser: MpUser = {
      id: data.user.id,
      nickname: data.user.nickname,
      avatar: data.user.avatar,
    };
    wx.setStorageSync(STORAGE_KEYS.user, storedUser);
  }
  pendingBindToken = "";
  pendingBindTokenAt = 0;
  cachedNeedLogin = false;
  bootstrapCompleted = true;
  wx.removeStorageSync(STORAGE_KEYS.loggedOut);
  return true;
}

export function clearSession(): void {
  const refreshToken = getRefreshToken();
  if (refreshToken) queueRevocation(refreshToken);
  sessionEpoch += 1;
  bootstrapCompleted = false;
  cachedNeedLogin = false;
  pendingBindToken = "";
  pendingBindTokenAt = 0;
  wx.removeStorageSync(STORAGE_KEYS.accessToken);
  wx.removeStorageSync(STORAGE_KEYS.refreshToken);
  wx.removeStorageSync(STORAGE_KEYS.user);
  clearTransientCache();
  try {
    const storeModule = require("./store") as typeof import("./store");
    storeModule.clearStore();
  } catch {
    // 缓存清理失败不阻断登出
  }
}

/** 用户是否已主动退出（退出后不再静默登录，直到显式重新登录） */
export function isLoggedOut(): boolean {
  return Boolean(wx.getStorageSync(STORAGE_KEYS.loggedOut));
}

// ============================================
// 登录
// ============================================

function wxLogin(): Promise<string> {
  return new Promise((resolve, reject) => {
    wx.login({
      success: (res) => {
        if (res.code) resolve(res.code);
        else reject(new Error("wx.login 未返回 code"));
      },
      fail: () => reject(new Error("微信登录失败，请重试")),
    });
  });
}

/**
 * 静默登录（可选携带 phoneCode 一步完成绑定）。
 * 结果 need-binding 时返回 bindToken，由登录页引导完成绑定。
 */
export async function login(phoneCode?: string): Promise<LoginOutcome> {
  const expectedEpoch = sessionEpoch;
  let code: string;
  try {
    code = await wxLogin();
  } catch (e) {
    return { kind: "failed", message: (e as Error).message };
  }

  try {
    const res = await rawRequest({
      url: "/api/auth/wechat/miniprogram-login",
      method: "POST",
      data: {
        code,
        clientId: MP_CLIENT_ID,
        ...(phoneCode ? { phoneCode } : {}),
      },
    });
    const body = res.data as ApiEnvelope<LoginResponseData>;

    if (res.statusCode === 200 && body.success && body.data) {
      if (body.data.needBinding) {
        return expectedEpoch === sessionEpoch
          ? { kind: "need-binding", bindToken: body.data.bindToken ?? "" }
          : { kind: "failed", message: "登录已取消" };
      }
      if (body.data.accessToken && body.data.refreshToken) {
        const saved = saveSession({
          accessToken: body.data.accessToken,
          refreshToken: body.data.refreshToken,
          user: body.data.user,
        }, expectedEpoch);
        return saved
          ? { kind: "ok" }
          : { kind: "failed", message: "登录已取消" };
      }
    }
    return { kind: "failed", message: body.error?.message ?? "登录失败，请重试", code: body.error?.code };
  } catch {
    return { kind: "failed", message: "网络异常，请稍后重试" };
  }
}

// ============================================
// Token 刷新（public client，refresh_token grant）
// ============================================

/**
 * 刷新结果：
 * - ok：已换发新 token
 * - invalid：refresh token 明确失效/被撤销，会话应清理
 * - transient：网络/服务端临时异常，保留会话，稍后重试
 */
export type RefreshOutcome = "ok" | "invalid" | "transient";

export async function refreshAccessToken(): Promise<RefreshOutcome> {
  const expectedEpoch = sessionEpoch;
  const refreshToken = getRefreshToken();
  if (!refreshToken) return "invalid";
  try {
    const res = await rawRequest({
      url: "/api/oauth/token",
      method: "POST",
      data: {
        grant_type: "refresh_token",
        client_id: MP_CLIENT_ID,
        refresh_token: refreshToken,
      },
    });
    const body = res.data as { access_token?: string; refresh_token?: string };
    if (res.statusCode === 200 && body.access_token) {
      const saved = saveSession({
        accessToken: body.access_token,
        refreshToken: body.refresh_token ?? refreshToken,
      }, expectedEpoch);
      return saved ? "ok" : "transient";
    }
    const oauthError = (res.data ?? {}) as { consent_uri?: unknown };
    if (res.statusCode === 400 && typeof oauthError.consent_uri === "string") {
      redirectToConsent();
      return "transient";
    }
    if (res.statusCode === 400 || res.statusCode === 401) {
      if (expectedEpoch !== sessionEpoch) return "transient";
      clearSession();
      return "invalid";
    }
    return "transient";
  } catch {
    return "transient";
  }
}

/**
 * 单飞刷新：bootstrap 与 API 401 重放共用同一在途刷新，
 * 避免并发 refresh_token 触发服务端轮换互踢（后到者失败清会话）。
 */
let refreshingPromise: Promise<RefreshOutcome> | null = null;
let refreshingToken = "";

export function refreshAccessTokenOnce(): Promise<RefreshOutcome> {
  const token = getRefreshToken();
  if (!refreshingPromise || refreshingToken !== token) {
    refreshingToken = token;
    const current = refreshAccessToken().finally(() => {
      if (refreshingPromise === current) {
        refreshingPromise = null;
        refreshingToken = "";
      }
    });
    refreshingPromise = current;
  }
  return refreshingPromise;
}

// ============================================
// 绑定（未绑定用户：短信验证码）
// ============================================

/**
 * 绑定手机号。
 *
 * 注意：/api/auth/wechat/bind 返回的是**内部会话 token（HS256）**，不可用于
 * /api/oauth/* 资源端点，因此本函数不持久化其返回值；绑定成功后应调用
 * bindAndLogin()（或 login()）换取 OAuth 双 Token。
 */
export async function bind(
  bindToken: string,
  payload:
    | { phoneCode: string }
    | { phone: string; code: string; allowAutoPassword?: boolean }
): Promise<BindOutcome> {
  try {
    const res = await rawRequest({
      url: "/api/auth/wechat/bind",
      method: "POST",
      data: { bindToken, ...payload },
    });
    const body = res.data as ApiEnvelope<Record<string, unknown>>;

    // 只要 bind 返回 success 即为绑定成功（其携带的内部会话 token 不使用）
    if (res.statusCode === 200 && body.success) {
      return { kind: "ok" };
    }
    return {
      kind: "failed",
      message: body.error?.message ?? "绑定失败，请重试",
      code: body.error?.code,
    };
  } catch {
    return { kind: "failed", message: "网络异常，请稍后重试" };
  }
}

/**
 * 绑定并登录（短信通道）：
 * bind 完成身份写入（ExternalIdentity）后，重新静默登录换取 RS256 OAuth 双 Token。
 *
 * 注意：bindToken 为服务端一次性令牌，bind 成功后即被消费——此后登录失败
 * 只能重试「登录」，不能重试「绑定」（详见 bound-login-failed 结果类型）。
 */
export async function bindAndLogin(
  bindToken: string,
  payload: { phone: string; code: string }
): Promise<BindOutcome> {
  const bound = await bind(bindToken, { ...payload, allowAutoPassword: true });
  if (bound.kind !== "ok") return bound;

  // 绑定已完成：登录失败（网络抖动等）重试一次，仍失败则交由调用方重试登录
  for (let attempt = 0; attempt < 2; attempt++) {
    const outcome = await login();
    if (outcome.kind === "ok") return { kind: "ok" };
    if (outcome.kind === "need-binding") break;
  }
  return { kind: "bound-login-failed", message: "绑定已完成，登录未完成，请重试登录" };
}

/** 发送绑定短信验证码（携带 bindToken 保证未注册号码也真实发码） */
export async function sendBindSmsCode(
  phone: string,
  bindToken: string
): Promise<{ ok: boolean; message?: string; code?: string }> {
  try {
    const res = await rawRequest({
      url: "/api/auth/send-code",
      method: "POST",
      data: { phone, type: "bind", bindToken },
    });
    const body = res.data as ApiEnvelope<{ expiresIn?: number }>;
    if (res.statusCode === 200 && body.success) return { ok: true };
    return {
      ok: false,
      message: body.error?.message ?? "验证码发送失败",
      code: body.error?.code,
    };
  } catch {
    return { ok: false, message: "网络异常，请稍后重试" };
  }
}

// ============================================
// 退出登录
// ============================================

interface PendingRevocation {
  token: string;
  queuedAt: number;
  attempts: number;
}

let revokeFlushPromise: Promise<boolean> | null = null;

function readPendingRevocations(): PendingRevocation[] {
  const value = wx.getStorageSync(STORAGE_KEYS.pendingRevocation) as unknown;
  if (!Array.isArray(value)) return [];
  const oldestAllowed = Date.now() - 30 * 24 * 60 * 60_000;
  return value.filter((item): item is PendingRevocation =>
    Boolean(
      item &&
      typeof item.token === "string" &&
      item.token &&
      typeof item.queuedAt === "number" &&
      item.queuedAt >= oldestAllowed
    )
  ).map((item) => ({
    token: item.token,
    queuedAt: item.queuedAt,
    attempts: typeof item.attempts === "number" ? item.attempts : 0,
  }));
}

function writePendingRevocations(records: PendingRevocation[]): void {
  if (records.length) wx.setStorageSync(STORAGE_KEYS.pendingRevocation, records);
  else wx.removeStorageSync(STORAGE_KEYS.pendingRevocation);
}

function queueRevocation(token: string): void {
  const records = readPendingRevocations().filter((item) => item.token !== token);
  records.push({ token, queuedAt: Date.now(), attempts: 0 });
  writePendingRevocations(records.slice(-10));
}

async function attemptRevocation(token: string): Promise<boolean> {
  try {
    const res = await rawRequest({
      url: "/api/oauth/revoke",
      method: "POST",
      data: { token, token_type_hint: "refresh_token", client_id: MP_CLIENT_ID },
    });
    return res.statusCode >= 200 && res.statusCode < 300;
  } catch {
    return false;
  }
}

export function flushPendingRevocations(): Promise<boolean> {
  if (revokeFlushPromise) return revokeFlushPromise;
  revokeFlushPromise = (async () => {
    const records = readPendingRevocations();
    for (const record of records) {
      const revoked = await attemptRevocation(record.token);
      if (!revoked) {
        writePendingRevocations(readPendingRevocations().map((item) =>
          item.token === record.token ? { ...item, attempts: item.attempts + 1 } : item
        ));
        return false;
      }
      writePendingRevocations(readPendingRevocations().filter((item) => item.token !== record.token));
    }
    return true;
  })().finally(() => {
    revokeFlushPromise = null;
  });
  return revokeFlushPromise;
}

/** 本地立即退出；撤销失败持久化到本机，启动时和下次登出时继续重试。 */
export async function logout(): Promise<boolean> {
  const token = getRefreshToken();
  if (token) queueRevocation(token);
  clearSession();
  pendingBindToken = "";
  wx.setStorageSync(STORAGE_KEYS.loggedOut, 1);
  return flushPendingRevocations();
}

// ============================================
// 启动与会话辅助
// ============================================

/** 未绑定状态暂存（登录页消费） */
let pendingBindToken = "";
let pendingBindTokenAt = 0;

/** bindToken 服务端 TTL 为 1 小时；预留 10 分钟主动刷新窗口 */
const BIND_TOKEN_FRESH_MS = 50 * 60 * 1000;

export function getPendingBindToken(): string {
  return pendingBindToken;
}

export function hasFreshPendingBindToken(): boolean {
  return Boolean(
    pendingBindToken && pendingBindTokenAt && Date.now() - pendingBindTokenAt < BIND_TOKEN_FRESH_MS
  );
}

export function setPendingBindToken(token: string): void {
  pendingBindToken = token;
  pendingBindTokenAt = token ? Date.now() : 0;
}

export function clearPendingBindToken(): void {
  pendingBindToken = "";
  pendingBindTokenAt = 0;
}

/** 应用启动：恢复会话（refresh）或静默登录；need-binding 时暂存 bindToken */
let bootstrapPromise: Promise<SessionResult> | null = null;
let bootstrapCompleted = false;

async function doBootstrap(): Promise<SessionResult> {
  // 用户主动退出后不静默登录：由「去登录」按钮显式触发
  if (isLoggedOut()) return { ok: false, reason: "need-login" };
  if (hasSession()) {
    const refresh = await refreshAccessTokenOnce();
    if (refresh === "ok" || refresh === "transient") return { ok: true };
  }
  const outcome = await login();
  if (outcome.kind === "ok") return { ok: true };
  if (outcome.kind === "need-binding") {
    setPendingBindToken(outcome.bindToken);
    return { ok: false, reason: "need-login" };
  }
  return { ok: false, reason: "error", message: outcome.message };
}

/**
 * 启动期静默登录（单飞：app.onLaunch 与页面调用共享同一次执行）。
 * 缓存 need-login，避免未绑定用户每个页面 onShow 都重复 wx.login；
 * 网络失败不缓存，页面重试可重新尝试。
 */
export function bootstrap(): Promise<SessionResult> {
  if (bootstrapCompleted && hasSession()) return Promise.resolve({ ok: true });
  if (cachedNeedLogin) return Promise.resolve({ ok: false, reason: "need-login" });
  if (!bootstrapPromise) {
    bootstrapPromise = doBootstrap()
      .then((result) => {
        bootstrapCompleted = true;
        if (result.ok) cachedNeedLogin = false;
        else if (result.reason === "need-login") cachedNeedLogin = true;
        return result;
      })
      .finally(() => {
        bootstrapPromise = null;
      });
  }
  return bootstrapPromise;
}

/**
 * 页面会话就绪检查：未登录时等待启动期静默登录完成（解决冷启动竞态）。
 * 返回明确状态，页面据此区分登录引导与网络错误。
 */
export async function ensureSession(): Promise<SessionResult> {
  if (bootstrapCompleted && hasSession()) return { ok: true };
  return bootstrap();
}
