import { api, ApiError } from "../../utils/api";
import { ensureSession } from "../../utils/auth";
import { setLastGifts } from "../../utils/cache";
import {
  formatPoints,
  maskPhone,
  REDEEM_ERROR_MESSAGES,
  resolveImageUrl,
} from "../../utils/format";
import {
  clearRequestId,
  getOrCreateRequestId,
  hasRequestId,
} from "../../utils/idempotency";
import { asArray, asRecord } from "../../utils/guards";
import { getGifts, getPointsRules, invalidateAfterRedeem, invalidateGifts } from "../../utils/store";
import { subscribeShipped } from "../../utils/subscribe";
import type { AddressItem, GiftItem, RedemptionItem } from "../../utils/types";

type GiftView = GiftItem & { costText: string; priceText: string };
type AddressRow = AddressItem & { phoneMasked: string };
type BottomAction = "submit" | "vip" | "earn" | "none";

Page({
  data: {
    loading: true,
    needLogin: false,
    notFound: false,
    gift: null as GiftView | null,
    availableText: "0",
    addresses: [] as AddressRow[],
    addressId: "",
    canRedeem: false,
    buttonText: "确认兑换",
    bottomAction: "submit" as BottomAction,
    unlockText: "升级解锁",
    submitting: false,
    error: "",
    pendingRequest: false,
  },

  giftId: "",
  giftRequestVersion: 0,
  addressRequestVersion: 0,
  /** 幂等请求号：按用户+礼品持久化，成功后才清除 */
  requestId: "",
  recentRedemption: null as RedemptionItem | null,
  recentConfirmed: false,
  pendingNoticeShown: false,
  pendingConfirmAccepted: false,
  leaveTimer: 0 as ReturnType<typeof setTimeout> | 0,

  onLoad(query: Record<string, string | undefined>) {
    this.giftId = query.id ?? "";
    void this.loadGift();
  },

  onUnload() {
    if (this.leaveTimer) clearTimeout(this.leaveTimer);
    this.leaveTimer = 0;
  },

  requestScope(): string {
    return `redeem:${this.giftId}`;
  },

  onShow() {
    // 从登录页返回：重新走登录/礼品/地址加载；从地址编辑页返回：只刷新地址簿
    if (this.data.needLogin && !this.data.loading) {
      void this.loadGift();
      return;
    }
    if (!this.data.loading && this.giftId) {
      void this.loadAddresses();
    }
  },

  retryLoad() {
    void this.loadGift();
  },

  async loadGift() {
    const version = ++this.giftRequestVersion;
    const session = await ensureSession();
    if (version !== this.giftRequestVersion) return;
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
    // 每次会话就绪后按当前用户解析未决 key（切换账号时不会复用旧用户 key）
    const pendingScope = this.requestScope();
    const hadPendingRequest = hasRequestId(pendingScope);
    this.requestId = getOrCreateRequestId(pendingScope);
    if (hadPendingRequest && !this.pendingNoticeShown) {
      this.pendingNoticeShown = true;
      this.setData({ pendingRequest: true });
      wx.showModal({
        title: "上次提交结果未知",
        content: "请先到兑换记录确认结果；重试会按上次提交的地址处理。",
        showCancel: false,
      });
    }
    try {
      const data = await getGifts();
      if (version !== this.giftRequestVersion) return;
      const giftList = asArray<GiftItem>(data.gifts);
      setLastGifts(giftList);
      const gift = giftList.find((g) => g.id === this.giftId) ?? null;
      if (!gift) {
        this.setData({
          loading: false,
          notFound: true,
          gift: null,
          canRedeem: false,
          bottomAction: "none",
          error: "",
        });
        return;
      }

      let unlockText = "升级解锁";
      if (gift.cost === null) {
        const rules = await getPointsRules().catch(() => null);
        if (version !== this.giftRequestVersion) return;
        const unlockLevel = rules?.levels.find((level) => level.redeemRate !== null)?.name;
        unlockText = unlockLevel ? `${unlockLevel}解锁` : "升级解锁";
      }

      const soldOut = gift.stock === 0;
      let bottomAction: BottomAction = "submit";
      let buttonText = "确认兑换";
      if (soldOut) {
        bottomAction = "none";
        buttonText = "已兑完";
      } else if (gift.cost === null) {
        bottomAction = "vip";
        buttonText = "查看会员权益";
      } else if (!gift.affordable) {
        bottomAction = "earn";
        buttonText = "去赚积分";
      }

      this.setData({
        loading: false,
        notFound: false,
        availableText: formatPoints(data.available),
        gift: {
          ...gift,
          image: gift.image ? resolveImageUrl(gift.image) : null,
          costText:
            gift.cost === null
              ? unlockText
              : soldOut
                ? "已兑完"
                : `${formatPoints(gift.cost)} 积分`,
          priceText: `¥${formatPoints(gift.priceYuan)}`,
        },
        canRedeem: bottomAction === "submit",
        bottomAction,
        unlockText,
        buttonText,
      });
      await this.loadAddresses();
      void this.loadRecentRedemption();
    } catch (e) {
      if (version !== this.giftRequestVersion) return;
      const err = e as ApiError;
      if (err.status === 401) {
        this.showLogin();
        return;
      }
      this.setData({ loading: false, error: err.message || "加载失败" });
    }
  },

  showLogin() {
    this.addressRequestVersion += 1;
    this.setData({
      loading: false,
      needLogin: true,
      gift: null,
      addresses: [],
      addressId: "",
      canRedeem: false,
      bottomAction: "none",
      error: "",
    });
  },

  async loadAddresses() {
    const version = ++this.addressRequestVersion;
    try {
      const data = await api.addresses();
      if (version !== this.addressRequestVersion) return;
      const addresses: AddressRow[] = asArray<AddressItem>(data.addresses).map((item) => ({
        ...item,
        phoneMasked: maskPhone(item.phone),
      }));
      const picked =
        addresses.find((a) => a.id === this.data.addressId) ??
        addresses.find((a) => a.isDefault) ??
        addresses[0];
      this.setData({ addresses, addressId: picked ? picked.id : "" });
    } catch (e) {
      if (version !== this.addressRequestVersion) return;
      const err = e as ApiError;
      if (err.status === 401) {
        this.showLogin();
        return;
      }
      this.setData({ error: err.message || "地址加载失败" });
    }
  },

  /** 跨设备/本地 key 丢失时的二次防重：最近 24h 同商品兑换提醒 */
  async loadRecentRedemption() {
    try {
      const data = await api.redemptions(0);
      const giftId = this.giftId;
      const now = Date.now();
      this.recentRedemption =
        asArray<RedemptionItem>(data.redemptions).find((item) => {
          if (!item.productId || item.productId !== giftId) return false;
          if (item.status === "CANCELLED" || item.status === "REFUNDED") return false;
          const createdAt = new Date(item.createdAt).getTime();
          return !isNaN(createdAt) && now - createdAt < 24 * 60 * 60 * 1000;
        }) ?? null;
    } catch {
      this.recentRedemption = null;
    }
  },

  goLogin() {
    wx.navigateTo({ url: "/pages/login/login" });
  },

  pickAddress(e: WechatMiniprogram.TouchEvent) {
    if (this.data.pendingRequest) {
      wx.showModal({
        title: "上次提交结果未知",
        content: "请先到兑换记录确认结果，再修改收货地址。",
        showCancel: false,
      });
      return;
    }
    this.setData({ addressId: e.currentTarget.dataset.id as string });
  },

  addAddress() {
    if (this.data.addresses.length >= 20) {
      wx.showToast({ title: "最多保存 20 个收货地址", icon: "none" });
      return;
    }
    wx.navigateTo({ url: "/pages/address-edit/address-edit" });
  },

  submit() {
    const { gift, addressId, bottomAction, submitting } = this.data;
    if (!gift || submitting || bottomAction !== "submit") return;
    if (!addressId) {
      wx.showToast({ title: "请先选择收货地址", icon: "none" });
      return;
    }
    if (this.data.pendingRequest && !this.pendingConfirmAccepted) {
      wx.showModal({
        title: "上次提交结果未知",
        content: "重试会按上次提交的地址处理，确认继续吗？建议先到兑换记录确认结果。",
        confirmText: "继续重试",
        success: (res) => {
          if (!res.confirm) return;
          this.pendingConfirmAccepted = true;
          void this.doSubmit();
        },
      });
      return;
    }
    // 本地无未决 key 时，用最近 24h 同商品记录做跨设备防重提醒
    if (!hasRequestId(this.requestScope()) && this.recentRedemption && !this.recentConfirmed) {
      wx.showModal({
        title: "重复兑换提醒",
        content: "你最近兑换过该礼品，确定继续兑换吗？",
        confirmText: "继续兑换",
        success: (res) => {
          if (!res.confirm) return;
          this.recentConfirmed = true;
          void this.doSubmit();
        },
      });
      return;
    }
    void this.doSubmit();
  },

  async doSubmit() {
    const { gift, addressId, submitting } = this.data;
    if (!gift || !addressId || submitting) return;
    this.setData({ submitting: true });
    try {
      await subscribeShipped();

      const scope = this.requestScope();
      const requestId = this.requestId || getOrCreateRequestId(scope);
      this.requestId = requestId;
      const result = await api.redeem({
        productId: gift.id,
        addressId,
        requestId,
        ...(gift.cost !== null ? { expectedPoints: gift.cost } : {}),
      });

      // 服务端幂等已确认成功：清除本地未决 key，并失效积分/礼品缓存
      clearRequestId(scope);
      this.requestId = "";
      invalidateAfterRedeem();

      wx.showToast({
        title: result.duplicated ? "已兑换成功，请勿重复提交" : "兑换成功",
        icon: "success",
      });
      if (this.leaveTimer) clearTimeout(this.leaveTimer);
      this.leaveTimer = setTimeout(() => {
        this.leaveTimer = 0;
        wx.redirectTo({ url: "/pages/records/records" });
      }, 800);
    } catch (e) {
      this.setData({ submitting: false });
      const err = e as ApiError;
      if (err.status === 401) {
        this.showLogin();
        wx.navigateTo({ url: "/pages/login/login" });
        return;
      }

      if (err.code === "PRICE_CHANGED") {
        invalidateGifts();
        const data = asRecord<{ points?: number }>(err.data);
        const pointsText =
          typeof data?.points === "number" ? `${formatPoints(data.points)} 积分` : "新的积分";
        wx.showModal({
          title: "所需积分已调整",
          content: `当前兑换所需 ${pointsText}，请确认最新信息后重试。`,
          showCancel: false,
          success: () => void this.loadGift(),
        });
        return;
      }

      if (err.code === "REDEMPTION_LIMIT_REACHED") {
        const data = asRecord<{
          limit?: number;
          windowDays?: number | null;
          remaining?: number;
        }>(err.data);
        const windowText = data?.windowDays ? `每 ${data.windowDays} 天` : "";
        const limitText = data?.limit ? `${windowText}最多兑换 ${data.limit} 件` : "已达兑换上限";
        const remainingText =
          typeof data?.remaining === "number" ? `，剩余 ${data.remaining} 件` : "";
        wx.showToast({ title: `${limitText}${remainingText}`, icon: "none" });
        return;
      }

      // 服务端已带 message；错误码文案兜底（网络抖动/网关错误等场景）
      const friendly = REDEEM_ERROR_MESSAGES[err.code] ?? err.message;
      wx.showToast({ title: friendly || "兑换失败", icon: "none" });
      if (err.code === "OUT_OF_STOCK" || err.code === "NOT_ELIGIBLE") {
        invalidateGifts();
        void this.loadGift();
      }
    }
  },

  goVip() {
    wx.navigateTo({ url: "/pages/vip/vip" });
  },

  goEarnPoints() {
    wx.navigateTo({ url: "/pages/spent-adjustments/spent-adjustments" });
  },

  manageAddress() {
    wx.navigateTo({ url: "/pages/addresses/addresses" });
  },

  goGifts() {
    wx.switchTab({ url: "/pages/gifts/gifts" });
  },
});
