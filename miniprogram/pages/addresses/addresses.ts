import { api, ApiError } from "../../utils/api";
import { ensureSession } from "../../utils/auth";
import { maskPhone } from "../../utils/format";
import { asArray } from "../../utils/guards";
import type { AddressItem } from "../../utils/types";

type AddressRow = AddressItem & { phoneMasked: string };

Page({
  data: {
    loading: true,
    loggedIn: false,
    addresses: [] as AddressRow[],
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
        addresses: [],
        error: session.reason === "error" ? session.message || "网络异常，请稍后重试" : "",
      });
      return;
    }
    this.setData({ loading: true, error: "" });
    try {
      const data = await api.addresses();
      if (version !== this.requestVersion) return;
      const addresses = asArray<AddressItem>(data.addresses).map((item) => ({
        ...item,
        phoneMasked: maskPhone(item.phone),
      }));
      this.setData({ loading: false, loggedIn: true, addresses });
    } catch (e) {
      if (version !== this.requestVersion) return;
      const err = e as ApiError;
      if (err.status === 401) {
        this.setData({ loading: false, loggedIn: false, addresses: [] });
        return;
      }
      this.setData({ loading: false, error: err.message || "鍦板潃鍔犺浇澶辫触" });
    }
  },

  add() {
    if (this.data.addresses.length >= 20) {
      wx.showToast({ title: "最多保存 20 个收货地址", icon: "none" });
      return;
    }
    wx.navigateTo({ url: "/pages/address-edit/address-edit" });
  },

  edit(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    wx.navigateTo({ url: `/pages/address-edit/address-edit?id=${id}` });
  },

  remove(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    wx.showModal({
      title: "删除地址",
      content: "确定删除该收货地址吗？",
      confirmColor: "#c25450",
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await api.deleteAddress(id);
          wx.showToast({ title: "已删除", icon: "success" });
          void this.load();
        } catch (err) {
          wx.showToast({ title: (err as Error).message || "删除失败", icon: "none" });
        }
      },
    });
  },

  goLogin() {
    wx.navigateTo({ url: "/pages/login/login" });
  },
});
