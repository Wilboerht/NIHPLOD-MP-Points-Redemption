interface PrivacySettingResult {
  needAuthorization: boolean;
}

function getPrivacySetting(): Promise<PrivacySettingResult> {
  return new Promise((resolve) => {
    if (!wx.getPrivacySetting) {
      resolve({ needAuthorization: false });
      return;
    }
    wx.getPrivacySetting({
      success: (res) => resolve({ needAuthorization: Boolean(res.needAuthorization) }),
      fail: () => resolve({ needAuthorization: false }),
    });
  });
}

/** 是否仍需要微信原生隐私授权（不依赖自定义勾选框）。 */
export async function privacyAuthorizationRequired(): Promise<boolean> {
  const setting = await getPrivacySetting();
  return setting.needAuthorization;
}

/** 在登录/手机号/绑定等敏感动作前调用；用户拒绝时返回 false。 */
export function ensurePrivacyAuthorized(): Promise<boolean> {
  return new Promise((resolve) => {
    if (!wx.requirePrivacyAuthorize) {
      resolve(true);
      return;
    }
    wx.requirePrivacyAuthorize({
      success: () => resolve(true),
      fail: () => resolve(false),
    });
  });
}

export function openPrivacyContract(): void {
  if (wx.openPrivacyContract) {
    wx.openPrivacyContract({
      fail: () => {
        wx.navigateTo({ url: "/pages/legal/legal?type=privacy" });
      },
    });
    return;
  }
  wx.navigateTo({ url: "/pages/legal/legal?type=privacy" });
}
