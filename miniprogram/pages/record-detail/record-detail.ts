import { api, ApiError } from "../../utils/api";
import { ensureSession } from "../../utils/auth";
import { getLastRedemption } from "../../utils/cache";
import {
  formatDateTime,
  formatPoints,
  maskPhone,
  REDEMPTION_STATUS_HINTS,
  REDEMPTION_STATUS_LABELS,
  resolveImageUrl,
} from "../../utils/format";
import { asArray } from "../../utils/guards";
import type {
  RedemptionDetail,
  RedemptionEvent,
  TrackingData,
  TrackingRoute,
} from "../../utils/types";

interface ItemView extends RedemptionDetail {
  statusText: string;
  statusHint: string;
  dateText: string;
  pointsText: string;
  imageUrl: string | null;
  phoneMasked: string;
  protectionText: string;
  refundText: string;
}

interface EventRow {
  id: string;
  title: string;
  time: string;
  reason: string;
}

/** 轨迹行：字段可能重复（同一时刻多条），预生成稳定 key 供 wx:for 使用 */
interface TrackingRow extends TrackingRoute {
  key: string;
}

Page({
  data: {
    loading: true,
    needLogin: false,
    item: null as ItemView | null,
    eventRows: [] as EventRow[],
    tracking: null as (TrackingData & { rows: TrackingRow[] }) | null,
    trackingLoading: false,
    trackingMessage: "",
    error: "",
  },

  redemptionId: "",
  requestVersion: 0,

  onLoad(query: Record<string, string | undefined>) {
    this.redemptionId = query.id ?? "";
    void this.load();
  },

  onShow() {
    if (this.data.needLogin && !this.data.loading) void this.load();
  },

  async load() {
    const version = ++this.requestVersion;
    this.setData({ loading: true, needLogin: false, error: "" });
    if (!this.redemptionId) {
      this.setData({ loading: false, error: "兑换记录参数缺失" });
      return;
    }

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

    try {
      const detail = await api.redemptionDetail(this.redemptionId);
      if (version !== this.requestVersion) return;
      const cached = getLastRedemption();
      const cachedImage =
        cached && cached.id === this.redemptionId ? cached.image : null;
      this.setData({
        loading: false,
        item: this.decorate(detail, cachedImage),
        eventRows: this.mapEvents(detail.events),
      });
      void this.loadTracking();
    } catch (e) {
      if (version !== this.requestVersion) return;
      const err = e as ApiError;
      if (err.status === 401) {
        this.showLogin();
        return;
      }
      this.setData({ loading: false, error: err.message || "加载失败" });
    }
  },

  showLogin() {
    this.setData({
      loading: false,
      needLogin: true,
      item: null,
      eventRows: [],
      tracking: null,
      trackingLoading: false,
      trackingMessage: "",
      error: "",
    });
  },

  decorate(item: RedemptionDetail, cachedImage: string | null): ItemView {
    const image = item.image || cachedImage;
    return {
      ...item,
      statusText: REDEMPTION_STATUS_LABELS[item.status] ?? item.status,
      statusHint: REDEMPTION_STATUS_HINTS[item.status] ?? "",
      dateText: formatDateTime(item.createdAt),
      pointsText: `-${formatPoints(item.points)} 积分`,
      imageUrl: image ? resolveImageUrl(image) : null,
      phoneMasked: item.phone ? maskPhone(item.phone) : "",
      protectionText:
        item.protectionActive && item.fulfillableAt
          ? `售后保护期至 ${formatDateTime(item.fulfillableAt)}`
          : "",
      refundText: item.refundedPoints ? `已退回 ${formatPoints(item.refundedPoints)} 积分` : "",
    };
  },

  mapEvents(events: RedemptionEvent[] | undefined): EventRow[] {
    return asArray<RedemptionEvent>(events).map((event) => ({
      id: event.id,
      title: REDEMPTION_STATUS_LABELS[event.toStatus] ?? event.toStatus,
      time: formatDateTime(event.createdAt),
      reason: event.reasonText || event.reasonCode || "",
    }));
  },

  async loadTracking() {
    if (!this.redemptionId) return;
    const version = this.requestVersion;
    this.setData({ trackingLoading: true, trackingMessage: "" });
    try {
      const data = await api.tracking(this.redemptionId);
      if (version !== this.requestVersion) return;
      const rows: TrackingRow[] = asArray<TrackingRoute>(data.routes)
        .slice()
        .reverse()
        .map((route, index) => ({ ...route, key: `${index}` }));
      this.setData({
        trackingLoading: false,
        tracking: { ...data, rows },
        trackingMessage: data.supported
          ? data.error ?? ""
          : "物流查询暂不可用，可凭运单号在顺丰官网查询",
      });
    } catch (e) {
      if (version !== this.requestVersion) return;
      const err = e as ApiError;
      if (err.status === 401) {
        this.showLogin();
        return;
      }
      this.setData({
        trackingLoading: false,
        tracking: null,
        trackingMessage:
          err.code === "NO_WAYBILL" ? "商家尚未录入运单号，发货后可查看物流" : err.message,
      });
    }
  },

  retry() {
    void this.load();
  },

  retryTracking() {
    void this.loadTracking();
  },

  goLogin() {
    wx.navigateTo({ url: "/pages/login/login" });
  },

  copyWaybill() {
    const waybill = this.data.tracking?.waybillNo || this.data.item?.waybillNo;
    if (!waybill) return;
    wx.setClipboardData({
      data: waybill,
      success: () => wx.showToast({ title: "运单号已复制", icon: "none" }),
    });
  },
});
