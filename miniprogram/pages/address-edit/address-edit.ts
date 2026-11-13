import { api, ApiError } from "../../utils/api";
import { ensureSession } from "../../utils/auth";
import type { AddressItem } from "../../utils/types";

type AddressErrorField = "recipient" | "phone" | "region" | "detail";

Page({
  data: {
    id: "",
    recipient: "",
    phone: "",
    region: "",
    regionArray: [] as string[],
    detail: "",
    isDefault: false,
    saving: false,
    loading: true,
    loggedIn: false,
    needLogin: false,
    notFound: false,
    loaded: false,
    loadError: false,
    error: "",
    errorField: "" as "" | AddressErrorField,
  },

  saveTimer: 0 as ReturnType<typeof setTimeout> | 0,

  onUnload() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = 0;
  },

  onLoad(query: Record<string, string | undefined>) {
    const id = query.id ?? "";
    wx.setNavigationBarTitle({ title: id ? "编辑地址" : "新增地址" });
    this.setData({ id });
    void this.load();
  },

  onShow() {
    if (this.data.needLogin && !this.data.loading) void this.load();
  },

  retryLoad() {
    void this.load();
  },

  async load() {
    this.setData({
      loading: true,
      error: "",
      errorField: "",
      notFound: false,
      loadError: false,
      loaded: false,
    });
    const session = await ensureSession();
    if (!session.ok) {
      this.setData({
        loading: false,
        loggedIn: false,
        needLogin: session.reason === "need-login",
        loadError: session.reason === "error",
        error: session.reason === "error" ? session.message || "网络异常，请稍后重试" : "",
      });
      return;
    }
    this.setData({ loggedIn: true, needLogin: false });
    const id = this.data.id;
    if (!id) {
      this.setData({ loading: false, loaded: true });
      return;
    }
    try {
      const data = await api.addresses();
      const address = data.addresses.find((a: AddressItem) => a.id === id);
      if (!address) {
        this.setData({ loading: false, notFound: true, loaded: true });
        return;
      }
      // 服务端 region 是自由字符串；仅在能稳定拆成 3 段时回填 picker
      const parts = address.region.split(/[\s,，]+/).filter(Boolean);
      this.setData({
        loading: false,
        loaded: true,
        recipient: address.recipient,
        phone: address.phone,
        region: address.region,
        regionArray: parts.length === 3 ? parts : [],
        detail: address.detail,
        isDefault: address.isDefault,
      });
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 401) {
        this.setData({ loggedIn: false, needLogin: true, loading: false });
      } else {
        this.setData({
          loadError: true,
          error: err.message || "地址加载失败",
          loading: false,
        });
      }
    }
  },

  goLogin() {
    wx.navigateTo({ url: "/pages/login/login" });
  },

  onRecipientInput(e: WechatMiniprogram.Input) {
    this.setData({ recipient: e.detail.value, error: "", errorField: "" });
  },

  onPhoneInput(e: WechatMiniprogram.Input) {
    this.setData({ phone: e.detail.value, error: "", errorField: "" });
  },

  onRegionChange(e: WechatMiniprogram.PickerChange) {
    const value = e.detail.value as string[];
    this.setData({
      regionArray: value,
      region: value.join(" "),
      error: "",
      errorField: "",
    });
  },

  onDetailInput(e: WechatMiniprogram.Input) {
    this.setData({ detail: e.detail.value, error: "", errorField: "" });
  },

  onDefaultChange(e: WechatMiniprogram.SwitchChange) {
    this.setData({ isDefault: e.detail.value, error: "", errorField: "" });
  },

  showFieldError(field: AddressErrorField, message: string) {
    this.setData({ error: message, errorField: field }, () => {
      wx.pageScrollTo({ selector: ".form-row-error", offsetTop: -140, duration: 250 });
    });
  },

  async save() {
    const { id, recipient, phone, region, detail, isDefault, saving, loggedIn, notFound } = this.data;
    if (saving || !loggedIn || notFound) return;
    if (!recipient.trim()) {
      this.showFieldError("recipient", "请填写收货人姓名");
      return;
    }
    if (!/^1[3-9]\d{9}$/.test(phone.trim())) {
      this.showFieldError("phone", "请输入正确的手机号");
      return;
    }
    if (!region) {
      this.showFieldError("region", "请选择省市区");
      return;
    }
    if (!detail.trim()) {
      this.showFieldError("detail", "请填写详细地址");
      return;
    }

    this.setData({ saving: true, error: "", errorField: "" });
    try {
      const payload = {
        recipient: recipient.trim(),
        phone: phone.trim(),
        region,
        detail: detail.trim(),
        isDefault,
      };
      if (id) {
        await api.updateAddress(id, payload);
      } else {
        await api.createAddress(payload);
      }
      wx.showToast({ title: "已保存", icon: "success" });
      if (this.saveTimer) clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => {
        this.saveTimer = 0;
        wx.navigateBack({
          delta: 1,
          fail: () => this.setData({ saving: false }),
        });
      }, 500);
    } catch (e) {
      this.setData({
        saving: false,
        error: (e as ApiError).message || "保存失败",
      });
    }
  },
});
