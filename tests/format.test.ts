import { describe, expect, it } from "vitest";
import {
  formatDateOnly,
  formatPoints,
  mapGiftRow,
  maskPhone,
  REDEMPTION_STATUS_LABELS,
} from "../miniprogram/utils/format";
import type { GiftItem } from "../miniprogram/utils/types";

const gift: GiftItem = {
  id: "g1",
  name: "测试礼品",
  description: "desc",
  image: "/uploads/gift.png",
  priceYuan: 100,
  cost: 100,
  affordable: true,
  stock: null,
  detail: {
    id: "g1",
    name: "测试礼品",
    images: [{ url: "/uploads/detail.png" }],
  },
};

describe("formatPoints", () => {
  it("formats integers with grouping", () => {
    expect(formatPoints(1234567)).toBe("1,234,567");
  });

  it("keeps negative debt values", () => {
    expect(formatPoints(-1200)).toBe("-1,200");
  });

  it("rounds to two decimals", () => {
    expect(formatPoints(12.345)).toBe("12.35");
  });
});

describe("maskPhone", () => {
  it("masks 11-digit phone", () => {
    expect(maskPhone("13800138000")).toBe("138****8000");
  });

  it("keeps other values unchanged", () => {
    expect(maskPhone("")).toBe("");
  });
});

describe("formatDateOnly", () => {
  it("formats ISO date in Asia/Shanghai", () => {
    expect(formatDateOnly("2026-11-13T04:00:00.000Z")).toBe("2026-11-13");
  });
});

describe("mapGiftRow", () => {
  it("strips detail and marks affordable gift", () => {
    const row = mapGiftRow(gift);
    expect("detail" in row).toBe(false);
    expect(row.statusText).toBe("可兑");
    expect(row.costText).toBe("100 积分");
  });

  it("marks sold out before affordability", () => {
    const row = mapGiftRow({ ...gift, stock: 0 });
    expect(row.statusText).toBe("已兑完");
    expect(row.costText).toBe("已兑完");
  });

  it("uses server/rules unlock text for locked gifts", () => {
    const row = mapGiftRow({ ...gift, cost: null }, { unlockText: "银卡会员解锁" });
    expect(row.costText).toBe("银卡会员解锁");
  });
});

describe("redemption status labels", () => {
  it("covers completed and after-sales statuses", () => {
    expect(REDEMPTION_STATUS_LABELS.COMPLETED).toBe("已完成");
    expect(REDEMPTION_STATUS_LABELS.AFTER_SALES_REQUESTED).toBe("售后审核中");
    expect(REDEMPTION_STATUS_LABELS.REFUNDED).toBe("已退款");
  });
});
