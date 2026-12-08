/**
 * 带鉴权的请求封装与业务接口
 *
 * - 自动附加 Bearer access token
 * - 401 时静默刷新（单飞）并重放一次；刷新失败则清会话并抛 401
 * - 统一错误：抛 ApiError（status/code/message），页面只需捕获展示 message
 */
import { rawRequest, type HttpMethod, type RawResponse } from "./request";
import {
  getAccessToken,
  refreshAccessTokenOnce,
  clearSession,
  redirectToConsent,
} from "./auth";
import { BASE_URL } from "./env";
import type {
  AddressInput,
  AddressItem,
  DeletionRequestInfo,
  GiftsData,
  LedgerPage,
  LoginHistoryItem,
  MembershipView,
  PointsOverview,
  PointsRules,
  ProfileUpdateInput,
  RedeemResult,
  RedemptionDetail,
  RedemptionsData,
  SecurityAuthorizationItem,
  SecurityDeviceItem,
  SecurityIdentityItem,
  SkinTestUsage,
  SpentAdjustmentsData,
  SpentApplicationInput,
  TrackingData,
  UserInfoClaims,
} from "./types";

export class ApiError extends Error {
  status: number;
  code: string;
  /** 错误信封中的 data（如 PRICE_CHANGED 的 points、限购信息） */
  data?: unknown;

  constructor(status: number, code: string, message: string, data?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

interface AuthRequestOptions {
  url: string;
  method?: HttpMethod;
  data?: Record<string, unknown>;
}

function extractError(statusCode: number, body: unknown): ApiError {
  const record = (body ?? {}) as {
    success?: boolean;
    error?: { code?: string; message?: string } | string;
    error_description?: string;
    data?: unknown;
  };

  let code = "UNKNOWN";
  let message = "请求失败，请稍后重试";

  if (record.error && typeof record.error === "object") {
    code = record.error.code ?? code;
    message = record.error.message ?? message;
  } else if (typeof record.error === "string") {
    // OAuth 口径错误：{ error: "invalid_token", error_description }
    code = record.error;
    message = record.error_description ?? message;
  } else if (record.error_description) {
    message = record.error_description;
  }

  return new ApiError(statusCode, code, message, record.data);
}

let redirectingToLogin = false;

/** 账号禁用：清会话 + 防并发跳登录页（登录页自身触发的错误不跳，避免循环） */
function forceLogout(message: string): void {
  clearSession();
  if (redirectingToLogin) return;
  const pages = getCurrentPages();
  const top = pages && pages.length ? pages[pages.length - 1] : null;
  if (top && top.route === "pages/login/login") return;
  redirectingToLogin = true;
  wx.showToast({ title: message, icon: "none" });
  setTimeout(() => {
    wx.reLaunch({
      url: "/pages/login/login",
      complete: () => {
        setTimeout(() => {
          redirectingToLogin = false;
        }, 1000);
      },
    });
  }, 600);
}

/** 响应信封统一解析：业务端点 { success, data } 取 data；OAuth 扁平响应直接返回 */
function resolveEnvelope<T>(res: RawResponse): T {
  const body = (res.data ?? {}) as {
    success?: boolean;
    data?: T;
    error?: unknown;
    error_description?: string;
    consent_uri?: unknown;
  };

  if (res.statusCode >= 200 && res.statusCode < 300 && body.success !== false) {
    return (body.data !== undefined ? body.data : body) as T;
  }

  const error = extractError(res.statusCode, body);
  if (error.code === "account_disabled" || error.code === "ACCOUNT_DISABLED") {
    forceLogout("账号已被禁用，请联系客服");
  }
  if (
    error.code === "CONSENT_REQUIRED" ||
    error.code === "consent_required" ||
    typeof body.consent_uri === "string"
  ) {
    redirectToConsent();
  }
  throw error;
}

export async function authRequest<T>(options: AuthRequestOptions): Promise<T> {
  const callWithToken = async (token: string) => {
    try {
      return await rawRequest({
        ...options,
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      throw new ApiError(0, "NETWORK", "网络异常，请稍后重试");
    }
  };

  const sentToken = getAccessToken();
  let res = await callWithToken(sentToken);

  if (res.statusCode === 401) {
    const latestToken = getAccessToken();
    if (latestToken && latestToken !== sentToken) {
      // 其它请求已完成刷新：直接用新 token 重放，避免二次 refresh
      res = await callWithToken(latestToken);
    } else {
      const refresh = await refreshAccessTokenOnce();
      if (refresh === "transient") {
        // 网络/服务端临时异常：保留会话，避免把用户强制登出
        throw new ApiError(0, "NETWORK", "网络异常，请稍后重试");
      }
      if (refresh === "invalid") {
        clearSession();
        throw new ApiError(401, "UNAUTHORIZED", "登录已过期，请重新登录");
      }
      res = await callWithToken(getAccessToken());
    }
    if (res.statusCode === 401) {
      clearSession();
      throw new ApiError(401, "UNAUTHORIZED", "登录已过期，请重新登录");
    }
  }

  return resolveEnvelope<T>(res);
}

/**
 * 带鉴权的文件上传（wx.uploadFile，multipart 字段名固定 file）：
 * 与 authRequest 同语义——401 时静默刷新并重放一次
 */
function uploadRequest<T>(url: string, filePath: string): Promise<T> {
  const doUpload = (token: string) =>
    new Promise<RawResponse>((resolve, reject) => {
      wx.uploadFile({
        url: `${BASE_URL}${url}`,
        filePath,
        name: "file",
        timeout: 60_000,
        header: { Authorization: `Bearer ${token}` },
        success: (res) => {
          let data: unknown = res.data;
          try {
            data = JSON.parse(res.data);
          } catch {
            // 非 JSON 响应保持原样，交由信封解析报错
          }
          resolve({ statusCode: res.statusCode, data });
        },
        fail: () => reject(new ApiError(0, "NETWORK", "上传失败，请检查网络后重试")),
      });
    });

  return (async () => {
    const sentToken = getAccessToken();
    let res = await doUpload(sentToken);
    if (res.statusCode === 401) {
      const latestToken = getAccessToken();
      if (latestToken && latestToken !== sentToken) {
        res = await doUpload(latestToken);
      } else {
        const refresh = await refreshAccessTokenOnce();
        if (refresh === "transient") {
          throw new ApiError(0, "NETWORK", "网络异常，请稍后重试");
        }
        if (refresh === "invalid") {
          clearSession();
          throw new ApiError(401, "UNAUTHORIZED", "登录已过期，请重新登录");
        }
        res = await doUpload(getAccessToken());
      }
      if (res.statusCode === 401) {
        clearSession();
        throw new ApiError(401, "UNAUTHORIZED", "登录已过期，请重新登录");
      }
    }
    return resolveEnvelope<T>(res);
  })();
}

// ============================================
// 业务接口（契约见官网 docs/sso-integration.md）
// ============================================

export const api = {
  /** 积分余额与最近 20 条流水 */
  points: () => authRequest<PointsOverview>({ url: "/api/oauth/points" }),

  /** 可兑换礼品（按当前等级折算积分） */
  gifts: () => authRequest<GiftsData>({ url: "/api/oauth/points/gifts" }),

  /** 兑换礼品（requestId 幂等；expectedPoints 用于检测等级/价格变化） */
  redeem: (body: {
    productId: string;
    addressId: string;
    requestId: string;
    expectedPoints?: number;
  }) => authRequest<RedeemResult>({ url: "/api/oauth/points/redeem", method: "POST", data: body }),

  /** 兑换记录（offset 分页，每页 10 条） */
  redemptions: (offset: number) =>
    authRequest<RedemptionsData>({ url: `/api/oauth/points/redemptions?offset=${offset}` }),

  /** 兑换详情（状态/售后/事件） */
  redemptionDetail: (redemptionId: string) =>
    authRequest<RedemptionDetail>({
      url: `/api/oauth/points/redemptions/${encodeURIComponent(redemptionId)}`,
    }),

  /** 兑换物流轨迹 */
  tracking: (redemptionId: string) =>
    authRequest<TrackingData>({
      url: `/api/oauth/points/redemptions/${encodeURIComponent(redemptionId)}/tracking`,
    }),

  /** 收货地址簿 */
  addresses: () => authRequest<{ addresses: AddressItem[] }>({ url: "/api/oauth/addresses" }),

  createAddress: (data: AddressInput) =>
    authRequest<{ address: AddressItem }>({
      url: "/api/oauth/addresses",
      method: "POST",
      data: { ...data },
    }),

  updateAddress: (id: string, data: AddressInput) =>
    authRequest<{ address: AddressItem }>({
      url: `/api/oauth/addresses/${encodeURIComponent(id)}`,
      // wx.request 不支持 PATCH；后端提供 PUT 兼容别名
      method: "PUT",
      data: { ...data },
    }),

  deleteAddress: (id: string) =>
    authRequest<Record<string, never>>({
      url: `/api/oauth/addresses/${encodeURIComponent(id)}`,
      method: "DELETE",
    }),

  /** 用户资料（GET；按 token scope 返回 nickname/avatar/gender/birthday 等） */
  userinfo: () => authRequest<UserInfoClaims>({ url: "/api/oauth/userinfo" }),

  /** 资料编辑（需 profile:write；PUT 为 PATCH 兼容别名，wx.request 不支持 PATCH） */
  updateProfile: (data: ProfileUpdateInput) =>
    authRequest<UserInfoClaims>({
      url: "/api/oauth/userinfo",
      method: "PUT",
      data: { ...data },
    }),

  /** 头像上传（≤5MB，JPG/PNG/WebP；返回绝对 URL，随后经 updateProfile 写入） */
  uploadAvatar: (filePath: string) =>
    uploadRequest<{ url: string }>("/api/oauth/userinfo/avatar", filePath),

  /** 近一年积分明细（offset 分页每页 20 条，含流水号） */
  pointsLedger: (offset: number) =>
    authRequest<LedgerPage>({ url: `/api/oauth/points/ledger?offset=${offset}` }),

  /** 会员等级/权益/升级进度 */
  membership: () => authRequest<MembershipView>({ url: "/api/oauth/membership" }),

  /** 积分规则（获取比例/有效期/等级门槛/兑礼率） */
  pointsRules: () => authRequest<PointsRules>({ url: "/api/oauth/points/rules" }),

  /** AI 测肤用量（会员权益之一；子站不可用时 usage 为 null） */
  skinTestUsage: () =>
    authRequest<{ usage: SkinTestUsage | null }>({ url: "/api/oauth/skin-test-usage" }),

  /** 消费补录申请列表 + 待审元信息 */
  spentAdjustments: () =>
    authRequest<SpentAdjustmentsData>({ url: "/api/oauth/spent-adjustments" }),

  /** 提交消费补录申请 */
  createSpentAdjustment: (data: SpentApplicationInput) =>
    authRequest<{ application: { id: string; status: string; statusLabel: string } }>({
      url: "/api/oauth/spent-adjustments",
      method: "POST",
      data: { ...data },
    }),

  /** 补录凭证上传（≤10MB 图片；返回原始值，私有存储时为 objectName） */
  uploadSpentProof: (filePath: string) =>
    uploadRequest<{ url: string; private: boolean }>("/api/oauth/spent-adjustments/upload", filePath),

  /** 账号注销：查询进行中的申请（无则 request: null） */
  deletionStatus: () =>
    authRequest<{ request: DeletionRequestInfo | null }>({ url: "/api/oauth/account/deletion" }),

  /** 账号注销：发送二次验证短信（发到本人手机号） */
  sendDeletionCode: () =>
    authRequest<{ expiresIn: number }>({
      url: "/api/oauth/account/deletion/send-code",
      method: "POST",
    }),

  /** 账号注销：提交申请（冷静期默认 7 天，可随时撤回；幂等） */
  requestDeletion: (data: { reason?: string; smsCode: string }) =>
    authRequest<{ request: DeletionRequestInfo; warnings: string[] }>({
      url: "/api/oauth/account/deletion",
      method: "POST",
      data: { ...data },
    }),

  /** 账号注销：撤回申请 */
  cancelDeletion: () =>
    authRequest<{ message: string }>({ url: "/api/oauth/account/deletion", method: "DELETE" }),

  // ============================================
  // 安全中心（设备 / 授权 / 绑定 / 登录历史）
  // ============================================

  /** 安全中心：活跃设备列表 */
  securityDevices: () =>
    authRequest<{ devices: SecurityDeviceItem[] }>({ url: "/api/oauth/security/devices" }),

  /** 安全中心：强制下线设备 */
  revokeSecurityDevice: (id: string) =>
    authRequest<{ message: string }>({
      url: `/api/oauth/security/devices/${encodeURIComponent(id)}`,
      method: "DELETE",
    }),

  /** 安全中心：已授权应用列表 */
  securityAuthorizations: () =>
    authRequest<{ authorizations: SecurityAuthorizationItem[] }>({
      url: "/api/oauth/security/authorizations",
    }),

  /** 安全中心：撤销应用授权 */
  revokeSecurityAuthorization: (clientId: string) =>
    authRequest<{ message: string }>({
      url: `/api/oauth/security/authorizations/${encodeURIComponent(clientId)}`,
      method: "DELETE",
    }),

  /** 安全中心：第三方绑定列表 */
  securityIdentities: () =>
    authRequest<{ identities: SecurityIdentityItem[] }>({
      url: "/api/oauth/security/identities",
    }),

  /** 安全中心：解绑第三方身份 */
  unbindSecurityIdentity: (id: string) =>
    authRequest<{ message: string }>({
      url: `/api/oauth/security/identities/${encodeURIComponent(id)}`,
      method: "DELETE",
    }),

  /** 安全中心：登录历史（最近 50 条） */
  securityLoginHistory: () =>
    authRequest<{ attempts: LoginHistoryItem[] }>({
      url: "/api/oauth/security/login-history",
    }),
};
