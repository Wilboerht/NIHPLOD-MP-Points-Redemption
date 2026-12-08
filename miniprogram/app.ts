import { bootstrap, flushPendingRevocations } from "./utils/auth";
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
    // 启动即尝试恢复/建立会话；need-binding 状态由登录页消费
    void flushPendingRevocations();
    void bootstrap();
  },
});
