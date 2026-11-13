import { api } from "../../utils/api";
import { ensureSession, getStoredUser, updateStoredUser } from "../../utils/auth";
import { formatPoints, LEVEL_CARD_BG_IMAGES, resolveImageUrl } from "../../utils/format";
import { getMembership, getPoints } from "../../utils/store";
import { getNavigationBarHeight, getStatusBarHeight } from "../../utils/ui";

/**
 * 小程序 ICP 备案号：备案通过后填入正式号码（如 "沪ICP备XXXXXXXX号-X"）。
 * 留空时页脚不展示备案行；小程序备案号与官网主体备案号后缀不同，
 * 以微信公众平台「小程序备案」查询结果为准。
 */
const ICP_BEIAN = "";

Page({
  data: {
    loggedIn: false,
    /** 首屏会话检查中（避免已登录用户闪现"未登录"卡片） */
    loading: true,
    /** 自定义导航栏状态栏高度（px） */
    statusBarHeight: 20,
    navigationBarHeight: 44,
    nickname: "微信用户",
    phoneMasked: "",
    avatar: "",
    availableText: "--",
    /** 个人资料卡背景样式（会员等级卡面 + 白色薄纱层） */
    cardStyle: "",
    /** 页脚：版权年份与 ICP 备案号（备案通过后替换 ICP_BEIAN） */
    year: new Date().getFullYear(),
    filingText: ICP_BEIAN,
    error: "",
  },

  requestVersion: 0,

  onLoad() {
    this.setData({
      statusBarHeight: getStatusBarHeight(),
      navigationBarHeight: getNavigationBarHeight(),
    });
  },

  onShow() {
    void this.load();
  },

  retryLoad() {
    void this.load();
  },

  async load() {
    const version = ++this.requestVersion;
    const session = await ensureSession();
    if (version !== this.requestVersion) return;
    if (!session.ok) {
      this.setData({
        loggedIn: false,
        loading: false,
        availableText: "--",
        cardStyle: "",
        error: session.reason === "error" ? session.message || "网络异常，请稍后重试" : "",
      });
      return;
    }
    const user = getStoredUser();
    this.setData({
      loggedIn: true,
      loading: false,
      error: "",
      nickname: user?.nickname || "微信用户",
      phoneMasked: "",
      avatar: user?.avatar ? resolveImageUrl(user.avatar) : "",
    });

    const results = await Promise.allSettled([
      getPoints(),
      api.userinfo(),
      getMembership(),
    ]);
    if (version !== this.requestVersion) return;
    const [pointsResult, infoResult, membershipResult] = results;
    const unauthorized = results.some(
      (result) =>
        result.status === "rejected" &&
        (result.reason as { status?: number }).status === 401
    );
    if (unauthorized) {
      this.setData({
        loggedIn: false,
        availableText: "--",
        cardStyle: "",
        error: "登录已过期，请重新登录",
      });
      return;
    }

    const hasFailure = results.some((result) => result.status === "rejected");
    this.setData({
      availableText:
        pointsResult.status === "fulfilled" ? formatPoints(pointsResult.value.available) : "--",
      error: hasFailure ? "部分信息暂未更新，请稍后重试" : "",
    });
    if (membershipResult.status === "fulfilled") {
      const membership = membershipResult.value;
      const bg = resolveImageUrl(LEVEL_CARD_BG_IMAGES[membership.membershipLevel] ?? "");
      this.setData({
        cardStyle: bg
          ? `background-image: linear-gradient(rgba(255, 255, 255, 0.22), rgba(255, 255, 255, 0.22)), url("${bg}");`
          : "",
      });
    } else {
      this.setData({ cardStyle: "" });
    }
    if (infoResult.status === "fulfilled") {
      const info = infoResult.value;
      const avatar = info.avatar ? resolveImageUrl(info.avatar) : "";
      this.setData({
        nickname: info.nickname || user?.nickname || "微信用户",
        avatar,
        // /userinfo 返回的已是脱敏手机号
        phoneMasked: info.phone || "",
      });
      const patch = {
        ...(info.nickname ? { nickname: info.nickname } : {}),
        ...(info.avatar ? { avatar: info.avatar } : {}),
      };
      if (Object.keys(patch).length > 0) updateStoredUser(patch);
    }
  },

  goLogin() {
    wx.navigateTo({ url: "/pages/login/login" });
  },

  goAddresses() {
    wx.navigateTo({ url: "/pages/addresses/addresses" });
  },

  goProfileEdit() {
    wx.navigateTo({ url: "/pages/profile-edit/profile-edit" });
  },

  goVip() {
    wx.navigateTo({ url: "/pages/vip/vip" });
  },

  goSpentAdjust() {
    wx.navigateTo({ url: "/pages/spent-adjustments/spent-adjustments" });
  },

  goRecords() {
    wx.navigateTo({ url: "/pages/records/records" });
  },

  goLedger() {
    wx.navigateTo({ url: "/pages/points-ledger/points-ledger" });
  },

  goPrivacy() {
    wx.navigateTo({ url: "/pages/legal/legal?type=privacy" });
  },

  goFollowUs() {
    wx.navigateTo({ url: "/pages/follow-us/follow-us" });
  },

  goSecurityCenter() {
    wx.navigateTo({ url: "/pages/security-center/security-center" });
  },

  goTerms() {
    wx.navigateTo({ url: "/pages/legal/legal?type=terms" });
  },

  /** 打开积分规则抽屉（组件 components/rules-sheet） */
  openRules() {
    const sheet = this.selectComponent("#rules-sheet") as unknown as {
      show: () => void;
    } | null;
    sheet?.show();
  },
});
