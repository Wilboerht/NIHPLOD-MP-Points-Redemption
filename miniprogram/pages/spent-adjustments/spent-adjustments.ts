import { api, ApiError } from "../../utils/api";
import { ensureSession } from "../../utils/auth";
import {
  formatDateOnly,
  formatPoints,
  SPENT_CHANNEL_LABELS,
  SPENT_STATUS_LABELS,
} from "../../utils/format";
import { asArray } from "../../utils/guards";
import type { SpentApplication } from "../../utils/types";

interface AppRow extends SpentApplication {
  channelLabel: string;
  statusLabel: string;
  dateText: string;
  purchasedAtText: string | null;
  amountText: string | null;
  reviewText: string | null;
  imageCount: number;
  undoText: string | null;
}

Page({
  data: {
    loading: true,
    loggedIn: false,
    rows: [] as AppRow[],
    pendingCount: 0,
    maxPending: 2,
    canSubmit: true,
    submitText: "申请补录",
    tipExpanded: false,
    error: "",
  },

  requestVersion: 0,

  onShow() {
    void this.load();
  },

  /** 下拉刷新 */
  async onPullDownRefresh() {
    try {
      await this.load();
    } finally {
      wx.stopPullDownRefresh();
    }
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
        loading: false,
        loggedIn: false,
        rows: [],
        error: session.reason === "error" ? session.message || "网络异常，请稍后重试" : "",
      });
      return;
    }
    this.setData({ loading: true, error: "" });
    try {
      const data = await api.spentAdjustments();
      if (version !== this.requestVersion) return;
      const rows: AppRow[] = asArray<SpentApplication>(data.applications).map((a) => ({
        ...a,
        channelLabel: SPENT_CHANNEL_LABELS[a.channel] ?? a.channel,
        statusLabel: SPENT_STATUS_LABELS[a.status] ?? a.status,
        dateText: formatDateOnly(a.createdAt),
        purchasedAtText: formatDateOnly(a.purchasedAt) || null,
        amountText:
          a.amountClaimed !== null ? `¥${formatPoints(a.amountClaimed)}` : null,
        reviewText:
          a.status === "APPROVED" && a.reviewAmount !== null
            ? `已核实 ¥${formatPoints(a.reviewAmount)}`
            : a.status === "REJECTED" && a.reviewNote
              ? `驳回原因：${a.reviewNote}`
              : null,
        imageCount: asArray<string>(a.images).length,
        undoText: a.undoReason ? `已撤销：${a.undoReason}` : null,
      }));
      const pendingCount = data.pendingCount ?? 0;
      const maxPending = data.maxPending ?? 2;
      const canSubmit = data.canSubmit ?? pendingCount < maxPending;
      this.setData({
        loading: false,
        loggedIn: true,
        rows,
        pendingCount,
        maxPending,
        canSubmit,
        submitText: canSubmit
          ? pendingCount > 0
            ? `申请补录 · ${pendingCount} 条待审`
            : "申请补录"
          : `待审核 ${pendingCount} 条，暂不可申请`,
      });
    } catch (e) {
      if (version !== this.requestVersion) return;
      const err = e as ApiError;
      if (err.status === 401) {
        this.setData({ loading: false, loggedIn: false, rows: [] });
        return;
      }
      this.setData({ loading: false, error: err.message || "补录记录加载失败" });
    }
  },

  toggleTips() {
    this.setData({ tipExpanded: !this.data.tipExpanded });
  },

  createNew() {
    if (!this.data.canSubmit) {
      wx.showToast({
        title: `最多同时 ${this.data.maxPending} 条待审核`,
        icon: "none",
      });
      return;
    }
    wx.navigateTo({ url: "/pages/spent-adjustment-new/spent-adjustment-new" });
  },

  goLogin() {
    wx.navigateTo({ url: "/pages/login/login" });
  },
});
