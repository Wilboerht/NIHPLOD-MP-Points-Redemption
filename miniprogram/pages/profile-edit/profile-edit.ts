import { api, ApiError } from "../../utils/api";
import { ensureSession, logout, updateStoredUser } from "../../utils/auth";
import { resolveImageUrl } from "../../utils/format";
import type { ProfileUpdateInput } from "../../utils/types";

const GENDER_OPTIONS: Array<{ label: string; value: "male" | "female" | null }> = [
  { label: "保密", value: null },
  { label: "男", value: "male" },
  { label: "女", value: "female" },
];

/** 昵称输入防抖：停止输入后再提交，避免逐字请求 */
const NICKNAME_SAVE_DELAY = 600;

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

Page({
  data: {
    loading: true,
    loggedIn: false,
    uploading: false,
    error: "",
    avatarUrl: "",
    /** 绑定手机号（账号信息，只读脱敏展示） */
    phoneMasked: "",
    nickname: "",
    genderOptions: GENDER_OPTIONS.map((o) => o.label),
    genderIndex: 0,
    today: "",
    /** 生日是否已设置（已设置 = 服务端锁定，不可修改） */
    birthdaySet: false,
    birthdayText: "",
  },

  /** 最近一次保存成功的资料，用于变更判断与失败回滚 */
  savedNickname: "",
  savedAvatarUrl: "",
  savedBirthday: "",
  savedGenderIndex: 0,
  loggingOut: false,
  /** 合并待提交字段，避免连续编辑时并发请求乱序 */
  pendingPatch: {} as ProfileUpdateInput,
  patchQueueRunning: false,
  nicknameTimer: 0 as ReturnType<typeof setTimeout> | 0,
  logoutTimer: 0 as ReturnType<typeof setTimeout> | 0,

  async onLoad() {
    const now = new Date();
    this.setData({
      today: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    });
    await this.load();
  },

  onShow() {
    // 从登录页返回后（仍未登录态）重试加载
    if (!this.data.loading && !this.data.loggedIn) {
      void this.load();
    }
  },

  onHide() {
    if (this.data.loggedIn && !this.loggingOut) {
      this.commitNickname(false);
    } else if (this.nicknameTimer) {
      clearTimeout(this.nicknameTimer);
      this.nicknameTimer = 0;
    }
  },

  onUnload() {
    if (this.nicknameTimer) clearTimeout(this.nicknameTimer);
    if (this.logoutTimer) clearTimeout(this.logoutTimer);
    this.nicknameTimer = 0;
    this.logoutTimer = 0;
  },

  retryLoad() {
    void this.load();
  },

  async load() {
    const session = await ensureSession();
    if (!session.ok) {
      this.setData({
        loading: false,
        loggedIn: false,
        error: session.reason === "error" ? session.message || "网络异常，请稍后重试" : "",
      });
      return;
    }
    this.loggingOut = false;
    this.setData({ loading: true, error: "" });
    try {
      const info = await api.userinfo();
      const avatar = info.avatar ? resolveImageUrl(info.avatar) : "";
      const normalizedGender =
        info.gender === "male" || info.gender === "female" ? info.gender : null;
      const genderIndex = GENDER_OPTIONS.findIndex((o) => o.value === normalizedGender);
      const index = genderIndex >= 0 ? genderIndex : 0;
      this.savedNickname = info.nickname ?? "";
      this.savedAvatarUrl = avatar;
      this.savedBirthday = info.birthday ? info.birthday.slice(0, 10) : "";
      this.savedGenderIndex = index;
      this.setData({
        loading: false,
        loggedIn: true,
        error: "",
        avatarUrl: avatar,
        // 脱敏手机号来自 /userinfo，不再使用登录响应里的完整手机号
        phoneMasked: info.phone || "",
        nickname: info.nickname ?? "",
        genderIndex: index,
        birthdaySet: Boolean(info.birthday),
        birthdayText: info.birthday ? info.birthday.slice(0, 10) : "",
      });
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 401) {
        this.setData({ loading: false, loggedIn: false, error: "" });
        return;
      }
      this.setData({ loading: false, error: err.message || "资料加载失败" });
    }
  },

  goLogin() {
    wx.navigateTo({ url: "/pages/login/login" });
  },

  /** 退出登录（账号操作归入个人资料页） */
  onLogout() {
    wx.showModal({
      title: "退出登录",
      content: "退出后需重新登录，积分与兑换记录不受影响。",
      confirmText: "退出",
      confirmColor: "#8a6d4b",
      success: (res) => {
        if (!res.confirm) return;
        this.loggingOut = true;
        this.setData({ loggedIn: false });
        if (this.nicknameTimer) {
          clearTimeout(this.nicknameTimer);
          this.nicknameTimer = 0;
        }
        this.pendingPatch = {};
        void logout().then((serverRevoked) => {
          wx.showToast({
            title: serverRevoked ? "已退出" : "本地已退出，撤销将自动重试",
            icon: "none",
          });
          if (this.logoutTimer) clearTimeout(this.logoutTimer);
          this.logoutTimer = setTimeout(() => {
            this.logoutTimer = 0;
            wx.reLaunch({ url: "/pages/home/home" });
          }, 500);
        });
      },
    });
  },

  onChooseAvatar(e: WechatMiniprogram.CustomEvent<{ avatarUrl: string }>) {
    const tempPath = e.detail.avatarUrl;
    if (!tempPath || this.data.uploading || !this.data.loggedIn || this.loggingOut) return;
    this.setData({ avatarUrl: tempPath, uploading: true });
    void this.uploadAvatar(tempPath);
  },

  async uploadAvatar(tempPath: string) {
    try {
      const result = await api.uploadAvatar(tempPath);
      if (this.loggingOut || !this.data.loggedIn) return;
      const url = resolveImageUrl(result.url);
      this.setData({ avatarUrl: url, uploading: false });
      this.queuePatch({ avatar: url });
    } catch (err) {
      if (this.loggingOut) return;
      this.setData({ avatarUrl: this.savedAvatarUrl, uploading: false });
      wx.showToast({ title: (err as ApiError).message || "头像上传失败", icon: "none" });
    }
  },

  onNicknameInput(e: WechatMiniprogram.Input) {
    this.setData({ nickname: e.detail.value });
    this.scheduleNicknameSave();
  },

  onNicknameBlur() {
    this.commitNickname(true);
  },

  scheduleNicknameSave() {
    if (this.nicknameTimer) clearTimeout(this.nicknameTimer);
    this.nicknameTimer = setTimeout(() => {
      this.nicknameTimer = 0;
      this.commitNickname(false);
    }, NICKNAME_SAVE_DELAY);
  },

  commitNickname(showHint: boolean) {
    if (!this.data.loggedIn || this.loggingOut) return;
    if (this.nicknameTimer) {
      clearTimeout(this.nicknameTimer);
      this.nicknameTimer = 0;
    }
    const nickname = this.data.nickname.trim();
    if (nickname === (this.pendingPatch.nickname ?? this.savedNickname)) return;
    if (!nickname) {
      this.setData({ nickname: this.pendingPatch.nickname ?? this.savedNickname });
      if (showHint) wx.showToast({ title: "昵称不能为空，已恢复原昵称", icon: "none" });
      return;
    }
    this.queuePatch({ nickname });
  },

  onGenderTap(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    const option = GENDER_OPTIONS[index];
    if (!option || index === this.data.genderIndex || this.loggingOut) return;
    this.setData({ genderIndex: index });
    this.queuePatch({ gender: option.value });
  },

  onBirthdayChange(e: WechatMiniprogram.PickerChange) {
    const birthday = String(e.detail.value);
    if (!birthday || this.data.birthdaySet || this.loggingOut) return;
    this.setData({ birthdayText: birthday, birthdaySet: true });
    this.queuePatch({ birthday });
  },

  /** 合并同一时间窗口内的修改，串行提交，避免字段互相覆盖 */
  queuePatch(patch: ProfileUpdateInput) {
    if (!this.data.loggedIn || this.loggingOut) return;
    this.pendingPatch = { ...this.pendingPatch, ...patch };
    if (!this.patchQueueRunning) void this.flushPatches();
  },

  async flushPatches() {
    if (this.patchQueueRunning) return;
    this.patchQueueRunning = true;
    try {
      while (Object.keys(this.pendingPatch).length > 0) {
        if (this.loggingOut) {
          this.pendingPatch = {};
          break;
        }
        const patch = this.pendingPatch;
        this.pendingPatch = {};
        try {
          await api.updateProfile(patch);
          if (!this.loggingOut) this.onPatchSaved(patch);
        } catch (e) {
          if (this.loggingOut) {
            this.pendingPatch = {};
            break;
          }
          const err = e as ApiError;
          if (err.status === 401) {
            this.pendingPatch = {};
            this.setData({ loggedIn: false, error: "" });
            wx.navigateTo({ url: "/pages/login/login" });
            break;
          }
          wx.showToast({ title: err.message || "自动保存失败", icon: "none" });
          const rollback: {
            nickname?: string;
            avatarUrl?: string;
            genderIndex?: number;
            birthdaySet?: boolean;
            birthdayText?: string;
          } = {};
          if (
            patch.nickname !== undefined &&
            this.pendingPatch.nickname === undefined &&
            this.data.nickname.trim() === patch.nickname
          ) {
            rollback.nickname = this.savedNickname;
          }
          if (
            patch.avatar !== undefined &&
            this.pendingPatch.avatar === undefined &&
            this.data.avatarUrl === patch.avatar
          ) {
            rollback.avatarUrl = this.savedAvatarUrl;
          }
          if (
            patch.gender !== undefined &&
            this.pendingPatch.gender === undefined &&
            GENDER_OPTIONS[this.data.genderIndex]?.value === patch.gender
          ) {
            rollback.genderIndex = this.savedGenderIndex;
          }
          if (
            patch.birthday !== undefined &&
            this.pendingPatch.birthday === undefined &&
            this.data.birthdayText === patch.birthday
          ) {
            rollback.birthdaySet = false;
            rollback.birthdayText = this.savedBirthday;
          }
          if (Object.keys(rollback).length > 0) this.setData(rollback);
        }
      }
    } finally {
      this.patchQueueRunning = false;
    }
  },

  onPatchSaved(patch: ProfileUpdateInput) {
    if (patch.nickname !== undefined) this.savedNickname = patch.nickname;
    if (patch.avatar !== undefined) this.savedAvatarUrl = patch.avatar;
    if (patch.birthday !== undefined) this.savedBirthday = patch.birthday;
    if (patch.gender !== undefined) {
      this.savedGenderIndex = GENDER_OPTIONS.findIndex((o) => o.value === patch.gender);
    }
    updateStoredUser({
      ...(patch.nickname !== undefined ? { nickname: patch.nickname } : {}),
      ...(patch.avatar !== undefined ? { avatar: patch.avatar } : {}),
    });
  },
});
