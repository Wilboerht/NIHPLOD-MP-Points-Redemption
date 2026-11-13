import { ApiError } from "../../utils/api";
import { ensureSession } from "../../utils/auth";
import { findLastGift, setLastGifts } from "../../utils/cache";
import { formatPoints, resolveImageUrl } from "../../utils/format";
import { asArray } from "../../utils/guards";
import { decoratePurchaseLink, type PurchaseLinkView } from "../../utils/purchase";
import { getGifts, getPointsRules } from "../../utils/store";
import type { GiftItem, GiftPurchaseLink } from "../../utils/types";
import { enableTimelineShare } from "../../utils/ui";

type GiftView = GiftItem & { costText: string; priceText: string };
type PrimaryAction = "redeem" | "vip" | "earn" | "none";

Page({
  data: {
    loading: true,
    needLogin: false,
    notFound: false,
    gift: null as GiftView | null,
    images: [] as string[],
    /** 当前画廊索引（多图时展示计数） */
    current: 0,
    benefits: [] as string[],
    purchaseLinks: [] as PurchaseLinkView[],
    canRedeem: false,
    primaryAction: "redeem" as PrimaryAction,
    buttonText: "立即兑换",
    unlockText: "升级解锁",
    canExpandIngredients: false,
    canExpandUsage: false,
    expandedDetails: {
      ingredients: false,
      usage: false,
    },
    error: "",
  },

  giftId: "",
  requestVersion: 0,
  /** 首次 onShow 与 onLoad 共用一次加载；之后从兑换/登录页返回时强制刷新 */
  hasShown: false,

  onLoad(query: Record<string, string | undefined>) {
    this.giftId = query.id ?? "";
    enableTimelineShare();
    void this.load(false);
  },

  onShow() {
    if (this.hasShown) {
      void this.load(true);
      return;
    }
    this.hasShown = true;
  },

  async load(force: boolean) {
    const version = ++this.requestVersion;
    if (!this.giftId) {
      this.setData({ loading: false, notFound: true, gift: null });
      return;
    }
    // 分享/订阅消息可冷启动直达本页：等待启动期登录完成
    const session = await ensureSession();
    if (version !== this.requestVersion) return;
    if (!session.ok) {
      if (session.reason === "error") {
        this.setData({
          loading: false,
          needLogin: false,
          error: session.message || "网络异常，请稍后重试",
        });
        return;
      }
      this.showLogin();
      return;
    }
    this.setData({ loading: true, needLogin: false, error: "" });
    try {
      // force=true 时跳过缓存，确保兑换后返回拿到最新积分/库存/可兑状态
      let gift = force ? null : findLastGift(this.giftId);
      if (!gift) {
        const data = await getGifts(force);
        if (version !== this.requestVersion) return;
        const giftList = asArray<GiftItem>(data.gifts);
        setLastGifts(giftList);
        gift = giftList.find((g) => g.id === this.giftId) ?? null;
      }
      if (!gift) {
        this.setData({ loading: false, notFound: true, gift: null, canRedeem: false });
        return;
      }

      let unlockText = "升级解锁";
      if (gift.cost === null) {
        const rules = await getPointsRules().catch(() => null);
        if (version !== this.requestVersion) return;
        const unlockLevel = rules?.levels.find((level) => level.redeemRate !== null)?.name;
        unlockText = unlockLevel ? `${unlockLevel}解锁` : "升级解锁";
      }

      const detailImages = asArray<{ url: string }>(gift.detail?.images)
        .map((i) => resolveImageUrl(i.url))
        .filter(Boolean);
      const images =
        detailImages.length > 0
          ? detailImages
          : gift.image
            ? [resolveImageUrl(gift.image)]
            : [];

      const soldOut = gift.stock === 0;
      let primaryAction: PrimaryAction = "redeem";
      let buttonText = "立即兑换";
      if (soldOut) {
        primaryAction = "none";
        buttonText = "已兑完";
      } else if (gift.cost === null) {
        primaryAction = "vip";
        buttonText = "升级会员";
      } else if (!gift.affordable) {
        primaryAction = "earn";
        buttonText = "去赚积分";
      }

      const ingredients = gift.detail?.ingredients ?? "";
      const usage = gift.detail?.usage ?? "";
      const shouldExpand = (text: string) => text.length > 160 || text.split(/\r?\n/).length > 3;
      this.setData({
        loading: false,
        notFound: false,
        error: "",
        gift: {
          ...gift,
          costText:
            gift.cost === null
              ? unlockText
              : soldOut
                ? "已兑完"
                : `${formatPoints(gift.cost)} 积分`,
          priceText: `¥${formatPoints(gift.priceYuan)}`,
        },
        images,
        current: 0,
        benefits: asArray<string>(gift.detail?.benefits),
        purchaseLinks: asArray<GiftPurchaseLink>(gift.detail?.purchaseLinks).map(
          decoratePurchaseLink
        ),
        canRedeem: primaryAction === "redeem",
        primaryAction,
        buttonText,
        unlockText,
        canExpandIngredients: shouldExpand(ingredients),
        canExpandUsage: shouldExpand(usage),
        expandedDetails: {
          ingredients: false,
          usage: false,
        },
      });
    } catch (e) {
      if (version !== this.requestVersion) return;
      const err = e as ApiError;
      if (err.status === 401) {
        this.showLogin();
        return;
      }
      // 后台刷新失败时保留已有详情，但明确提示数据可能滞后
      if (force && this.data.gift) {
        this.setData({ loading: false, error: "刷新失败，当前展示的信息可能不是最新" });
        return;
      }
      this.setData({ loading: false, error: err.message || "加载失败" });
    }
  },

  showLogin() {
    this.setData({
      loading: false,
      needLogin: true,
      gift: null,
      images: [],
      benefits: [],
      purchaseLinks: [],
      canRedeem: false,
      primaryAction: "none",
      error: "",
    });
  },

  toggleDetail(e: WechatMiniprogram.TouchEvent) {
    const key = e.currentTarget.dataset.key as "ingredients" | "usage";
    if (key !== "ingredients" && key !== "usage") return;
    const canExpand = key === "ingredients" ? this.data.canExpandIngredients : this.data.canExpandUsage;
    if (!canExpand) return;
    this.setData({
      [`expandedDetails.${key}`]: !this.data.expandedDetails[key],
    });
  },

  retry() {
    void this.load(true);
  },

  goGifts() {
    wx.switchTab({ url: "/pages/gifts/gifts" });
  },

  goLogin() {
    wx.navigateTo({ url: "/pages/login/login" });
  },

  /** 画廊滑动：记录当前索引用于计数 */
  onSwiperChange(e: WechatMiniprogram.CustomEvent<{ current: number }>) {
    this.setData({ current: e.detail.current });
  },

  /** 点击图片全屏预览 */
  previewImage(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    const urls = this.data.images;
    if (urls.length === 0) return;
    wx.previewImage({ urls, current: urls[index] ?? urls[0] });
  },

  onPrimaryAction() {
    const action = this.data.primaryAction;
    if (action === "redeem") {
      this.goRedeem();
      return;
    }
    if (action === "vip") {
      this.goVip();
      return;
    }
    if (action === "earn") {
      this.goEarnPoints();
    }
  },

  goRedeem() {
    if (!this.data.canRedeem) return;
    wx.navigateTo({ url: `/pages/redeem/redeem?id=${this.giftId}` });
  },

  goVip() {
    wx.navigateTo({ url: "/pages/vip/vip" });
  },

  goEarnPoints() {
    wx.navigateTo({ url: "/pages/spent-adjustments/spent-adjustments" });
  },

  openPurchaseLink(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    const link = this.data.purchaseLinks[index];
    if (!link) return;

    const jump = link.jump;
    if (jump?.type === "miniprogram" && jump.shortLink) {
      wx.navigateToMiniProgram({
        shortLink: jump.shortLink,
        fail: () => this.tryAppIdJump(link),
      });
      return;
    }
    this.tryAppIdJump(link);
  },

  tryAppIdJump(link: GiftPurchaseLink) {
    const jump = link.jump;
    if (jump?.type === "miniprogram" && jump.appId) {
      wx.navigateToMiniProgram({
        appId: jump.appId,
        ...(jump.path ? { path: jump.path } : {}),
        fail: () => this.copyPurchaseLink(link.url),
      });
      return;
    }
    this.copyPurchaseLink(link.url);
  },

  copyPurchaseLink(url: string) {
    if (!url) {
      wx.showToast({ title: "暂无可跳转链接", icon: "none" });
      return;
    }
    wx.setClipboardData({
      data: url,
      success: () => {
        wx.showToast({ title: "链接已复制，请在浏览器打开", icon: "none" });
      },
    });
  },

  onShareAppMessage() {
    const name = this.data.gift?.name ?? "积分好礼";
    return {
      title: `${name} · NIHPLOD 积分礼遇`,
      path: `/pages/gift-detail/gift-detail?id=${this.giftId}`,
    };
  },

  onShareTimeline() {
    const name = this.data.gift?.name ?? "积分好礼";
    return {
      title: `${name} · NIHPLOD 积分礼遇`,
      query: `id=${encodeURIComponent(this.giftId)}`,
    };
  },
});
