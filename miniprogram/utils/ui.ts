/**
 * 界面辅助工具
 */

/**
 * 自定义导航栏：获取状态栏高度（px）
 * app.onLaunch 已通过 wx.getWindowInfo 缓存；异常场景兜底 20（iPhone 状态栏典型值）
 */
export function getStatusBarHeight(): number {
  const app = getApp<IAppOption>();
  return app?.globalData?.statusBarHeight || 20;
}

/** 自定义导航栏内容高度：按微信胶囊的位置与高度计算 */
export function getNavigationBarHeight(): number {
  const app = getApp<IAppOption>();
  return app?.globalData?.navigationBarHeight || 44;
}

/** 显式启用朋友圈分享菜单（仅定义 onShareTimeline 时部分版本不会自动出现） */
export function enableTimelineShare(): void {
  try {
    wx.showShareMenu({
      withShareTicket: true,
      menus: ["shareAppMessage", "shareTimeline"],
    });
  } catch {
    // 低版本基础库不支持时忽略
  }
}
