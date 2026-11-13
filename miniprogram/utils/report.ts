/**
 * 生产错误上报（不记录 token/手机号等敏感信息）。
 * 优先使用实时日志；低版本/未开通时静默跳过。
 */
export function reportError(scope: string, error: unknown): void {
  try {
    const message =
      error instanceof Error
        ? `${error.name}: ${error.message}`
        : typeof error === "string"
          ? error
          : JSON.stringify(error);
    const pages = getCurrentPages();
    const route = pages && pages.length ? pages[pages.length - 1].route : "";
    const logger = wx.getRealtimeLogManager?.();
    if (logger) {
      logger.error(scope, route, message);
    }
  } catch {
    // 上报失败不影响业务
  }
}
