import {
  bindAndLogin,
  clearPendingBindToken,
  getPendingBindToken,
  hasFreshPendingBindToken,
  hasSession,
  isLoggedOut,
  isStaleBindTokenError,
  login,
  recordPrivacyConsent,
  sendBindSmsCode,
  setPendingBindToken,
} from "../../utils/auth";
import { ensurePrivacyAuthorized } from "../../utils/privacy";

Page({
  data: {
    phase: "loading" as "loading" | "ready" | "error" | "consent",
    bindToken: "",
    phone: "",
    code: "",
    counting: 0,
    codeSending: false,
    busy: false,
    error: "",
    agreed: false,
  },

  timer: 0 as ReturnType<typeof setInterval> | 0,
  leaveTimer: 0 as ReturnType<typeof setTimeout> | 0,
  leaving: false,

  onLoad(query?: Record<string, string | undefined>) {
    if (query && query.consent === "1") {
      this.setData({ phase: "consent", agreed: false, error: "" });
      return;
    }
    void this.init();
  },

  onUnload() {
    if (this.timer) clearInterval(this.timer);
    if (this.leaveTimer) clearTimeout(this.leaveTimer);
    this.leaveTimer = 0;
  },

  async init() {
    if (hasSession()) {
      this.done();
      return;
    }
    // 主动退出后：不自动静默登录，直接展示登录页（一键登录按钮 + 短信兜底仅在本微信号需要绑定时出现）
    if (isLoggedOut()) {
      this.setData({ phase: "ready", bindToken: "", error: "" });
      return;
    }
    await this.silentLogin();
  },

  /** 静默登录：已绑定直接登录成功；未绑定进入登录页（携带 bindToken，展示短信兜底） */
  async silentLogin() {
    // bindToken 服务端 1h 过期：旧的 token 不再复用，重新静默登录换取
    const existing = hasFreshPendingBindToken() ? getPendingBindToken() : "";
    if (!existing) clearPendingBindToken();
    let token = existing;
    if (!token) {
      const outcome = await login();
      if (outcome.kind === "ok") {
        this.done();
        return;
      }
      if (outcome.kind === "need-binding") {
        token = outcome.bindToken;
        setPendingBindToken(token);
      } else {
        this.setData({ phase: "error", error: outcome.message });
        return;
      }
    }
    this.setData({ phase: "ready", bindToken: token, error: "" });
  },

  /** 失败重试：重新初始化（退出态回到登录页，其余状态重试静默登录） */
  retry() {
    this.setData({ phase: "loading", error: "" });
    void this.init();
  },

  async done() {
    if (this.leaving) return;
    this.leaving = true;
    if (this.data.agreed) {
      const ok = await recordPrivacyConsent();
      if (!ok) {
        this.leaving = false;
        this.setData({ error: "隐私政策同意保存失败，请重试" });
        return;
      }
    }
    wx.showToast({ title: "登录成功", icon: "success" });
    if (this.leaveTimer) clearTimeout(this.leaveTimer);
    this.leaveTimer = setTimeout(() => {
      this.leaveTimer = 0;
      this.leave();
    }, 600);
  },

  /** 有来源页（「去登录」引导进入）时原路返回，由来源页 onShow 刷新；否则回首页 tab */
  leave() {
    if (getCurrentPages().length > 1) {
      wx.navigateBack({ delta: 1 });
      return;
    }
    wx.switchTab({ url: "/pages/home/home" });
  },

  onAgreeToggle() {
    this.setData({ agreed: !this.data.agreed, error: "" });
  },

  async onConsentSubmit() {
    if (this.data.busy) return;
    if (!this.data.agreed) {
      this.setData({ error: "请先勾选同意《服务条款》和《隐私政策》" });
      return;
    }
    this.setData({ busy: true, error: "" });
    if (!(await ensurePrivacyAuthorized())) {
      this.setData({ busy: false, error: "请先完成微信隐私授权" });
      return;
    }
    const ok = await recordPrivacyConsent();
    if (!ok) {
      this.setData({ busy: false, error: "同意记录同步失败，请检查网络后重试" });
      return;
    }
    this.setData({ busy: false });
    wx.switchTab({ url: "/pages/home/home" });
  },

  async onGetPhoneNumber(e: WechatMiniprogram.CustomEvent<{ code?: string }>) {
    if (this.data.busy) return;
    if (!this.data.agreed) {
      this.setData({ error: "请先勾选同意《服务条款》和《隐私政策》" });
      return;
    }
    if (!(await ensurePrivacyAuthorized())) {
      this.setData({ error: "请先完成微信隐私授权" });
      return;
    }
    const code = e.detail.code;
    if (!code) {
      this.setData({
        error: this.data.bindToken
          ? "未授权手机号，可使用下方短信验证码绑定"
          : "未授权手机号，请重试",
      });
      return;
    }
    this.setData({ busy: true, error: "" });
    // 微信原生一键登录：已绑定账户直接登录；新用户一步完成「创建官网账户 + 绑定手机号」
    const outcome = await login(code);
    if (outcome.kind === "ok") {
      this.setData({ busy: false });
      this.done();
      return;
    }
    if (outcome.kind === "need-binding") {
      setPendingBindToken(outcome.bindToken);
      this.setData({
        busy: false,
        bindToken: outcome.bindToken,
        error: outcome.bindToken
          ? "绑定未完成，请重试或使用短信验证码"
          : "绑定会话获取失败，请重试",
      });
      return;
    }
    // 该微信已绑定其它真实账户（如微信侧换号）：手机号通道不可改绑，退回微信静默登录
    if (outcome.code === "WECHAT_ALREADY_BOUND") {
      const fallback = await login();
      this.setData({ busy: false });
      if (fallback.kind === "ok") {
        this.done();
        return;
      }
      if (fallback.kind === "need-binding") {
        setPendingBindToken(fallback.bindToken);
        this.setData({
          bindToken: fallback.bindToken,
          error: fallback.bindToken
            ? "绑定未完成，请重试或使用短信验证码"
            : "绑定会话获取失败，请重试",
        });
        return;
      }
      this.setData({ error: fallback.message || outcome.message });
      return;
    }
    this.setData({ busy: false, error: outcome.message });
  },

  onPhoneInput(e: WechatMiniprogram.Input) {
    this.setData({ phone: e.detail.value, error: "" });
  },

  onCodeInput(e: WechatMiniprogram.Input) {
    this.setData({ code: e.detail.value, error: "" });
  },

  async sendCode() {
    if (this.data.codeSending || this.data.counting > 0 || this.data.busy) return;
    const phone = this.data.phone.trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      this.setData({ error: "请输入正确的手机号" });
      return;
    }
    if (!this.data.bindToken) {
      this.setData({ error: "绑定会话已失效，请重试登录" });
      return;
    }
    if (!hasFreshPendingBindToken()) {
      this.setData({ bindToken: "", error: "绑定会话已过期，正在重新获取…" });
      clearPendingBindToken();
      void this.refreshBindSession();
      return;
    }

    if (!(await ensurePrivacyAuthorized())) {
      this.setData({ error: "请先完成微信隐私授权" });
      return;
    }
    this.setData({ codeSending: true, error: "" });
    try {
      const result = await sendBindSmsCode(phone, this.data.bindToken);
      if (!result.ok) {
        if (isStaleBindTokenError(result.code)) {
          this.setData({ bindToken: "", error: "绑定会话已失效，正在重新获取…" });
          clearPendingBindToken();
          void this.refreshBindSession();
          return;
        }
        this.setData({ error: result.message ?? "验证码发送失败" });
        return;
      }
      wx.showToast({ title: "验证码已发送", icon: "none" });
      if (this.timer) clearInterval(this.timer);
      this.setData({ counting: 60 });
      this.timer = setInterval(() => {
        const next = Math.max(0, this.data.counting - 1);
        this.setData({ counting: next });
        if (next <= 0 && this.timer) {
          clearInterval(this.timer);
          this.timer = 0;
        }
      }, 1000);
    } finally {
      this.setData({ codeSending: false });
    }
  },

  async submitSms() {
    if (this.data.busy) return;
    if (!this.data.agreed) {
      this.setData({ error: "请先勾选同意《服务条款》和《隐私政策》" });
      return;
    }
    const phone = this.data.phone.trim();
    const code = this.data.code.trim();
    if (!this.data.bindToken) {
      this.setData({ error: "绑定会话已失效，请重试登录" });
      return;
    }
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      this.setData({ error: "请输入正确的手机号" });
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      this.setData({ error: "请输入 6 位验证码" });
      return;
    }
    this.setData({ busy: true, error: "" });
    // 短信通道：bind 完成绑定后重新静默登录换取 OAuth 双 Token（bind 返回的会话 token 不适用）
    const outcome = await bindAndLogin(this.data.bindToken, { phone, code });
    this.setData({ busy: false });
    if (outcome.kind === "ok") {
      this.done();
      return;
    }
    if (outcome.kind === "bound-login-failed") {
      // bindToken 已被服务端消费：清空暂存后重新登录（重试「绑定」必失败）
      clearPendingBindToken();
      this.setData({ bindToken: "", error: "" });
      wx.showToast({ title: "绑定已完成，正在登录", icon: "none" });
      void this.refreshBindSession();
      return;
    }
    if (isStaleBindTokenError(outcome.code)) {
      // bindToken 过期/已失效：清空后重新静默登录换取新令牌，再让用户重新获取验证码
      clearPendingBindToken();
      this.setData({
        bindToken: "",
        error: "绑定会话已失效，已自动刷新，请重新获取验证码",
      });
      void this.refreshBindSession();
      return;
    }
    if (outcome.code === "WECHAT_ALREADY_BOUND") {
      // 该微信已绑定其它账户：短信通道不可改绑，退回静默登录
      clearPendingBindToken();
      this.setData({ bindToken: "", error: "" });
      wx.showToast({ title: "该微信已绑定其他账户，正在登录", icon: "none" });
      void this.refreshBindSession();
      return;
    }
    this.setData({ error: outcome.message });
  },

  /** 重新获取绑定会话（不依赖主动退出标记；未绑定用户会拿到新 bindToken） */
  async refreshBindSession() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: "" });
    const outcome = await login();
    if (outcome.kind === "ok") {
      this.setData({ busy: false });
      this.done();
      return;
    }
    if (outcome.kind === "need-binding") {
      setPendingBindToken(outcome.bindToken);
      this.setData({
        busy: false,
        phase: "ready",
        bindToken: outcome.bindToken,
        error: outcome.bindToken
          ? "绑定会话已刷新，请重新获取验证码"
          : "绑定会话获取失败，请重试",
      });
      return;
    }
    this.setData({ busy: false, phase: "error", error: outcome.message });
  },

  goPrivacy() {
    wx.navigateTo({ url: "/pages/legal/legal?type=privacy" });
  },

  goTerms() {
    wx.navigateTo({ url: "/pages/legal/legal?type=terms" });
  },

  skip() {
    this.leaving = true;
    if (this.leaveTimer) clearTimeout(this.leaveTimer);
    this.leaveTimer = 0;
    this.leave();
  },
});
