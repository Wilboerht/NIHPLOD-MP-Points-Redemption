import { ensureSession } from "../../utils/auth";
import { setLastGifts } from "../../utils/cache";
import {
  formatPoints,
  LEVEL_CARD_BG_IMAGES,
  mapGiftRow,
  resolveImageUrl,
} from "../../utils/format";
import type { GiftRow } from "../../utils/format";
import { asArray } from "../../utils/guards";
import { getGifts, getMembership, getPointsRules } from "../../utils/store";
import type { GiftItem } from "../../utils/types";
import { enableTimelineShare, getNavigationBarHeight, getStatusBarHeight } from "../../utils/ui";

Page({
  data: {
    loading: true,
    loggedIn: false,
    /** 自定义导航栏状态栏高度（px） */
    statusBarHeight: 20,
    navigationBarHeight: 44,
    availableText: "0",
    /** 当前等级是否可参与兑礼（普通会员为 false，展示升级引导） */
    canRedeem: false,
    /** 会员等级名称（头部积分卡） */
    levelName: "",
    /** 头部积分卡背景样式（会员等级卡面 + 白色薄纱层） */
    cardStyle: "",
    /** 升级引导文案（服务端门槛/等级名） */
    upgradeText: "升级会员，解锁积分兑礼",
    gifts: [] as GiftRow[],
    error: "",
  },

  requestVersion: 0,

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
      this.setData({
        loading: false,
        loggedIn: false,
        gifts: [],
        error: session.reason === "error" ? session.message || "网络异常，请稍后重试" : "",
      });
      return;
    }
    this.setData({ loading: true, error: "" });
    try {
      const [data, membership, rules] = await Promise.all([
        getGifts(force),
        getMembership(force).catch(() => null),
        getPointsRules(force).catch(() => null),
      ]);
      if (version !== this.requestVersion) return;
      const giftList = asArray<GiftItem>(data.gifts);
      setLastGifts(giftList);
      const canRedeem = data.redeemRate !== null;
      const displayLevel = membership?.membershipLevel ?? data.membershipLevel;
      const cardBg = resolveImageUrl(LEVEL_CARD_BG_IMAGES[displayLevel] ?? "");
      const unlockLevel = rules?.levels.find((level) => level.redeemRate !== null)?.name;
      this.setData({
        loading: false,
        loggedIn: true,
        availableText: formatPoints(data.available),
        canRedeem,
        levelName: membership?.currentLevel.name ?? "",
        upgradeText: membership?.nextLevel
          ? `累计消费满 ¥${formatPoints(membership.nextLevel.minSpent)} 升级 ${membership.nextLevel.name}`
          : "升级会员，解锁积分兑礼",
        cardStyle: cardBg
          ? `background-image: linear-gradient(135deg, rgba(255, 255, 255, 0.34) 0%, rgba(255, 255, 255, 0.14) 100%), url("${cardBg}");`
          : "",
        gifts: giftList.map((gift) =>
          mapGiftRow(gift, {
            unlockText: unlockLevel ? `${unlockLevel}解锁` : "升级解锁",
          })
        ),
      });
    } catch (e) {
      if (version !== this.requestVersion) return;
      const err = e as Error & { status?: number };
      if (err.status === 401) {
        this.setData({ loading: false, loggedIn: false, gifts: [] });
        return;
      }
      this.setData({ loading: false, error: err.message || "礼品加载失败" });
    }
  },

  goLogin() {
    wx.navigateTo({ url: "/pages/login/login" });
  },

  goVip() {
    wx.navigateTo({ url: "/pages/vip/vip" });
  },

  goLedger() {
    wx.navigateTo({ url: "/pages/points-ledger/points-ledger" });
  },

  goRecords() {
    wx.navigateTo({ url: "/pages/records/records" });
  },

  /** 获取积分：进入消费补录，提交未计入的官方渠道订单 */
  goSpentAdjust() {
    wx.navigateTo({ url: "/pages/spent-adjustments/spent-adjustments" });
  },

  /** 积分规则（组件 components/rules-sheet，与「我的」页共用） */
  openRules() {
    const sheet = this.selectComponent("#rules-sheet") as unknown as {
      show: () => void;
    } | null;
    sheet?.show();
  },

  onShareAppMessage() {
    return { title: "NIHPLOD 积分礼遇，好礼免费兑", path: "/pages/gifts/gifts" };
  },

  onShareTimeline() {
    return { title: "NIHPLOD 积分礼遇，好礼免费兑" };
  },

  openGift(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    wx.navigateTo({ url: `/pages/gift-detail/gift-detail?id=${id}` });
  },
});
