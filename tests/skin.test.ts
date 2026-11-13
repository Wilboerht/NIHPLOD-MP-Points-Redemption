import { describe, expect, it } from "vitest";
import { buildSkinView } from "../miniprogram/utils/skin";
import type { SkinTestUsage } from "../miniprogram/utils/types";

function usage(overrides: Partial<SkinTestUsage> = {}): SkinTestUsage {
  return {
    level: "GOLD",
    totalUsed: 5,
    todayUsed: 1,
    quota: { lifetimeLimit: 20, dailyLimit: 3, unlimited: false },
    remaining: 15,
    todayCheckedIn: true,
    ...overrides,
  };
}

describe("buildSkinView", () => {
  it("returns null for unavailable sub-site", () => {
    expect(buildSkinView(null)).toBeNull();
  });

  it("shows finite remaining and check-in state", () => {
    const view = buildSkinView(usage());
    expect(view?.remainingText).toBe("剩余 15 次");
    expect(view?.checkedInToday).toBe(true);
    expect(view?.checkedInKnown).toBe(true);
  });

  it("computes remaining for old sub-sites without remaining", () => {
    const view = buildSkinView(usage({ remaining: undefined as unknown as null }));
    expect(view?.remainingText).toBe("剩余 15 次");
  });

  it("shows unlimited when quota says so", () => {
    const view = buildSkinView(
      usage({
        remaining: null,
        quota: { lifetimeLimit: null, dailyLimit: null, unlimited: true },
      })
    );
    expect(view?.remainingText).toBe("不限次");
  });

  it("hides check-in chip when old sub-site omits the field", () => {
    const view = buildSkinView(usage({ todayCheckedIn: undefined }));
    expect(view?.checkedInKnown).toBe(false);
  });
});
