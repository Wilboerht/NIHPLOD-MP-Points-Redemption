import { bootstrap, flushPendingRevocations } from "./utils/auth";
import { privacyAuthorizationRequired } from "./utils/privacy";
import { reportError } from "./utils/report";

function setupUpdateManager(): void {
  try {
    const manager = wx.getUpdateManager();
    manager.onUpdateReady(() => {
      wx.showModal({
        title: "发现新版本",
        content: "新版本已准备好，是否重启应用？",
        success: (res) => {
          if (res.confirm) manager.applyUpdate();
        },
      });
    });
    manager.onUpdateFailed(() => {
      // 新版本下载失败时静默，不影响当前版本使用
    });
  } catch {
    // 低版本基础库没有更新管理器
  }
}

App<IAppOption>({
  globalData: {
    statusBarHeight: 0,
    navigationBarHeight: 44,
  },

  onError(error) {
    reportError("app:onError", error);
  },

  onUnhandledRejection(res) {
    reportError("app:onUnhandledRejection", res.reason);
  },

  onPageNotFound() {
    wx.switchTab({ url: "/pages/home/home" });
  },

  onLaunch() {
    setupUpdateManager();
    try {
      const info = wx.getWindowInfo();
      this.globalData.statusBarHeight = info.statusBarHeight ?? 0;
    } catch {
      this.globalData.statusBarHeight = 0;
    }
    try {
      const menu = wx.getMenuButtonBoundingClientRect();
      const gap = Math.max(0, menu.top - this.globalData.statusBarHeight);
      if (menu.height > 0) this.globalData.navigationBarHeight = menu.height + gap * 2;
    } catch {
      this.globalData.navigationBarHeight = 44;
    }
    // 微信原生隐私授权未完成时，先到登录页处理，避免 bootstrap 处理账号数据。
    void (async () => {
      void flushPendingRevocations();
      if (await privacyAuthorizationRequired()) {
        wx.reLaunch({ url: "/pages/login/login?consent=1" });
        return;
      }
      void bootstrap();
    })();
  },
});
