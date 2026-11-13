import { api } from "../../utils/api";
import { ensureSession, getStoredUser } from "../../utils/auth";
import { setLastGifts } from "../../utils/cache";
import { SKIN_MP_APPID } from "../../utils/constants";
import {
  formatDateOnly,
  formatPoints,
  LEVEL_CARD_BG_IMAGES,
  mapGiftRow,
  resolveImageUrl,
} from "../../utils/format";
import type { GiftRow } from "../../utils/format";
import { asArray } from "../../utils/guards";
import { buildSkinView, type SkinView } from "../../utils/skin";
import { getGifts, getMembership, getPoints } from "../../utils/store";
import type { GiftItem } from "../../utils/types";
import { enableTimelineShare, getNavigationBarHeight, getStatusBarHeight } from "../../utils/ui";

Page({
  data: {
    loading: true,
    loggedIn: false,
    /** 自定义导航栏状态栏高度（px），onLoad 时由全局缓存填充 */
    statusBarHeight: 20,
    navigationBarHeight: 44,
    availableText: "0",
    nickname: "微信用户",
    avatar: "",
    levelName: "",
    memberId: "",
    cardBg: "",
    hotGifts: [] as GiftRow[],
    /** 30 天内即将过期积分汇总（服务端 expiringSoon） */
    expiringSoonText: "",
    expiringSoonDate: "",
    skinUsage: null as SkinView | null,
    skinUsageLoading: false,
    skinUsageError: false,
    error: "",
  },

  requestVersion: 0,
  skinRequestVersion: 0,

  onLoad() {
    enableTimelineShare();
    this.setData({
      statusBarHeight: getStatusBarHeight(),
      navigationBarHeight: getNavigationBarHeight(),
    });
  },

  onShow() {
    void this.load();
  },

  /** 下拉刷新 */
  async onPullDownRefresh() {
    try {
      await this.load(true);
    } finally {
      wx.stopPullDownRefresh();
    }
  },

  retryLoad() {
    void this.load();
  },

  async load(force = false) {
    const version = ++this.requestVersion;
    const session = await ensureSession();
    if (version !== this.requestVersion) return;
    if (!session.ok) {
      this.skinRequestVersion += 1;
      this.setData({
        loading: false,
        loggedIn: false,
        error: session.reason === "error" ? session.message || "网络异常，请稍后重试" : "",
        hotGifts: [],
        expiringSoonText: "",
        expiringSoonDate: "",
        skinUsage: null,
        skinUsageLoading: false,
        skinUsageError: false,
      });
      return;
    }
    this.setData({ loading: true, error: "", skinUsageLoading: true, skinUsageError: false });
    void this.loadSkinUsage();
    try {
      const [data, giftsData, membershipData, userinfoData] = await Promise.all([
        getPoints(force),
        getGifts(force).catch(() => null),
        getMembership(force).catch(() => null),
        api.userinfo().catch(() => null),
      ]);
      if (version !== this.requestVersion) return;

      let hotGifts: GiftRow[] = [];
      if (giftsData) {
        const giftList = asArray<GiftItem>(giftsData.gifts);
        setLastGifts(giftList);
        const unlockLevel = membershipData?.nextLevel?.name;
        hotGifts = giftList
          .slice(0, 3)
          .map((gift) =>
            mapGiftRow(gift, {
              unlockText: unlockLevel ? `${unlockLevel}解锁` : "升级解锁",
            })
          );
      }

      const storedUser = getStoredUser();
      const avatar = userinfoData?.avatar || storedUser?.avatar || "";
      const expiring = data.expiringSoon;
      this.setData({
        loading: false,
        loggedIn: true,
        availableText: formatPoints(data.available),
        nickname: userinfoData?.nickname || storedUser?.nickname || "微信用户",
        avatar: avatar ? resolveImageUrl(avatar) : "",
        levelName: membershipData?.currentLevel.name ?? "",
        memberId: membershipData?.memberId ?? "",
        cardBg: membershipData
          ? resolveImageUrl(LEVEL_CARD_BG_IMAGES[membershipData.membershipLevel] ?? "")
          : "",
        hotGifts,
        expiringSoonText: expiring ? formatPoints(expiring.points) : "",
        expiringSoonDate: expiring ? formatDateOnly(expiring.date) : "",
      });
    } catch (e) {
      if (version !== this.requestVersion) return;
      const err = e as Error & { status?: number };
      if (err.status === 401) {
        this.skinRequestVersion += 1;
        this.setData({
          loading: false,
          loggedIn: false,
          hotGifts: [],
          expiringSoonText: "",
          expiringSoonDate: "",
          skinUsage: null,
          skinUsageLoading: false,
          skinUsageError: false,
        });
        return;
      }
      this.setData({ loading: false, error: err.message || "积分加载失败" });
    }
  },

  async loadSkinUsage() {
    const version = ++this.skinRequestVersion;
    this.setData({ skinUsageLoading: true, skinUsageError: false });
    try {
      const data = await api.skinTestUsage();
      if (version !== this.skinRequestVersion) return;
      const usage = buildSkinView(data.usage);
      this.setData({
        skinUsage: usage,
        skinUsageLoading: false,
        skinUsageError: !usage,
      });
    } catch {
      if (version !== this.skinRequestVersion) return;
      this.setData({ skinUsage: null, skinUsageLoading: false, skinUsageError: true });
    }
  },

  reloadSkinUsage() {
    if (this.data.loggedIn) void this.loadSkinUsage();
  },

  goLogin() {
    wx.navigateTo({ url: "/pages/login/login" });
  },

  goGifts() {
    wx.switchTab({ url: "/pages/gifts/gifts" });
  },

  goVip() {
    wx.navigateTo({ url: "/pages/vip/vip" });
  },

  /** 等级提升：进入消费补录，提交未计入的官方渠道订单 */
  goSpentAdjust() {
    wx.navigateTo({ url: "/pages/spent-adjustments/spent-adjustments" });
  },

  goSkinTest() {
    wx.navigateToMiniProgram({
      appId: SKIN_MP_APPID,
      fail: () => {
        wx.showToast({ title: "打开失败，请在微信中搜索「肌智派」", icon: "none" });
      },
    });
  },

  openGift(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    wx.navigateTo({ url: `/pages/gift-detail/gift-detail?id=${id}` });
  },

  onShareAppMessage() {
    return { title: "NIHPLOD 积分礼遇，好礼免费兑", path: "/pages/home/home" };
  },

  onShareTimeline() {
    return { title: "NIHPLOD 积分礼遇，好礼免费兑" };
  },
});
