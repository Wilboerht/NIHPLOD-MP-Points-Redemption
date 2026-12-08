/** 礼品购买链接展示/跳转归一化（纯函数，便于测试） */
import type { GiftPurchaseJump, GiftPurchaseLink } from "./types";

export interface PurchaseLinkView extends GiftPurchaseLink {
  jump: GiftPurchaseJump;
  icon: string;
  actionLabel: string;
}

const PLATFORM_ICONS: Record<string, string> = {
  tmall: "/images/platforms/tmall.svg",
  xiaohongshu: "/images/platforms/xiaohongshu.svg",
  douyin: "/images/platforms/douyin.svg",
};

function resolvePlatformKey(link: GiftPurchaseLink): string {
  const platform = (link.platform || "").trim().toLowerCase();
  const explicit = (link.platformKey || "").trim().toLowerCase();
  if (explicit) return explicit;
  if (platform.includes("天猫") || platform.includes("tmall")) return "tmall";
  if (platform.includes("小红书") || platform.includes("xiaohongshu") || platform.includes("xhs")) {
    return "xiaohongshu";
  }
  if (platform.includes("抖音") || platform.includes("douyin") || platform.includes("tiktok")) {
    return "douyin";
  }
  if (platform.includes("微信小店") || platform.includes("微信小铺")) return "wechat-shop";
  return "";
}

/**
 * 服务端权威字段是 jump；旧数据可能只有顶层 shortLink/path。
 * 顶层 path 无 appId 时无法直接跳转，退回复制网页链接。
 */
export function normalizePurchaseJump(link: GiftPurchaseLink): GiftPurchaseJump {
  if (link.jump) {
    const jump = link.jump;
    if (jump.type === "miniprogram" && !jump.shortLink && !jump.appId) {
      return link.miniProgramShortLink
        ? { type: "miniprogram", shortLink: link.miniProgramShortLink }
        : { type: "copy" };
    }
    return jump;
  }
  if (link.miniProgramShortLink) {
    return { type: "miniprogram", shortLink: link.miniProgramShortLink };
  }
  return { type: "copy" };
}

export function decoratePurchaseLink(link: GiftPurchaseLink): PurchaseLinkView {
  const key = resolvePlatformKey(link);
  const platform = (link.platform || "").trim() || "该平台";
  return {
    ...link,
    jump: normalizePurchaseJump(link),
    icon: PLATFORM_ICONS[key] ?? "",
    actionLabel: `在${platform}购买`,
  };
}
