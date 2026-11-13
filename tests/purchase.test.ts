import { describe, expect, it } from "vitest";
import { decoratePurchaseLink, normalizePurchaseJump } from "../miniprogram/utils/purchase";
import type { GiftPurchaseLink } from "../miniprogram/utils/types";

const base: GiftPurchaseLink = {
  id: "p1",
  platform: "天猫国际",
  platformKey: "tmall",
  url: "https://example.com/item",
};

describe("purchase links", () => {
  it("uses jump as the authoritative field", () => {
    const link = {
      ...base,
      jump: { type: "miniprogram" as const, appId: "wx123", path: "pages/item" },
    };
    expect(normalizePurchaseJump(link)).toEqual(link.jump);
  });

  it("falls back to top-level shortLink", () => {
    const link = { ...base, miniProgramShortLink: "#小程序://tmall/abc" };
    expect(normalizePurchaseJump(link)).toEqual({
      type: "miniprogram",
      shortLink: "#小程序://tmall/abc",
    });
  });

  it("copies when only top-level path exists without appId", () => {
    const link = { ...base, miniProgramPath: "pages/item" };
    expect(normalizePurchaseJump(link)).toEqual({ type: "copy" });
  });

  it("does not crash when platform is missing", () => {
    const view = decoratePurchaseLink({ ...base, platform: "" });
    expect(view.actionLabel).toBe("在该平台购买");
  });

  it("maps platform icons", () => {
    expect(decoratePurchaseLink(base).icon).toContain("tmall.svg");
  });
});
