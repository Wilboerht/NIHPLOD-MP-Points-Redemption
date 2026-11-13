# nihplod-points-mp

NIHPLOD 积分小程序（纯积分兑换）：微信登录 → 积分余额/近一年明细（含流水号）→ 会员权益 → 兑礼 → 收货地址 / 兑换记录 / 顺丰物流 / 消费补录 / 资料编辑 / 分享与订阅消息 / 账号注销。

小程序**直连官网 OAuth 端点**（无需自建后端），登录与业务契约见官网仓库 `docs/sso-integration.md`「微信小程序接入（独立小程序）」章节；数据源矩阵见 `docs/data-contracts.md`。

## 目录结构

```
miniprogram/
├── app.ts / app.json / app.wxss       # 应用入口与全局样式
├── components/
│   ├── app-image/                     # 图片加载失败占位
│   ├── error-state/                   # 统一错误态 + 重试
│   └── rules-sheet/                   # 积分规则抽屉（服务端规则）
├── utils/
│   ├── env.ts                         # 环境配置（BASE_URL / clientId / 订阅模板）
│   ├── request.ts                     # wx.request Promise 封装（20s 超时，不含鉴权）
│   ├── auth.ts                        # 登录 / 绑定 / 刷新 / 退出 / 会话状态机
│   ├── api.ts                         # 带鉴权请求（401 单飞刷新重放）+ 业务接口
│   ├── store.ts                       # points/gifts/membership/rules TTL 缓存
│   ├── idempotency.ts                 # 兑换/补录 requestId 持久化
│   ├── purchase.ts                     # 礼品购买链接归一化
│   ├── guards.ts                      # 服务端响应顶层防御
│   ├── cache.ts                       # 页面间轻量数据传递
│   ├── subscribe.ts                   # 订阅消息（fail-soft）
│   ├── format.ts                      # 格式化与文案映射
│   ├── skin.ts                        # AI 测肤用量展示
│   ├── report.ts                      # 生产错误上报
│   └── types.ts                       # 与官网接口契约对齐的类型
└── pages/                             # home / gifts / gift-detail / redeem / addresses /
                                       # address-edit / records / record-detail / profile-edit /
                                       # points-ledger / vip / spent-adjustments /
                                       # spent-adjustment-new / account-deletion /
                                       # security-center / legal / follow-us / login / me
```

## 初始化配置

1. **AppID**：`project.config.json` 中已配置正式 AppID（`wx9fb8f3d1c719c4ed`），更换主体时在此替换；
2. **后端地址**：`miniprogram/utils/env.ts` 的 `ENV`（`prod` 连线上 `https://nihplod.cn`，`dev` 连本地 `http://127.0.0.1:3000`，需在开发者工具「详情 → 本地设置」勾选「不校验合法域名」）；
3. **微信平台**：小程序需绑定与官网同一微信开放平台账号（UnionID 聚合）；配置 request 合法域名、**uploadFile 合法域名**（头像/补录凭证上传必需），并按需配置 downloadFile；「用户隐私保护指引」需声明手机号、收货地址、相册/相机、头像等；
4. **官网侧**：SSO 后台创建 public OAuth Client `wechat-mp-points`（scopes 建议：`openid profile phone membership profile:write birthday`，安全中心另需 `security:manage`；redirectUris 填 https 公网占位回调；建议 `accessTokenTtlSeconds=900`），并在 `MINIPROGRAM_CLIENTS` 登记 AppID/AppSecret；
5. **订阅消息**：官网 env 的 `MP_POINTS_TEMPLATE_SHIPPED` / `MP_POINTS_TEMPLATE_SPENT_REVIEW` 必须与 `utils/env.ts` 的 `SUBSCRIBE_TMPL_SHIPPED` / `SUBSCRIBE_TMPL_SPENT_REVIEW` 完全一致；
6. **备案/法务**：ICP 备案号与法务文案上线前专项确认。

## 开发与检查

```bash
npm install
npm run typecheck   # tsc --noEmit
npm run lint        # eslint
npm test            # vitest run
npm run check       # typecheck + lint + test
```

微信开发者工具直接导入本目录（`miniprogramRoot` 已指向 `miniprogram/`），工具内置 TS 编译（`useCompilerPlugins: ["typescript"]`），无需额外构建。

## 关键约定

- **积分规则**：首页“即将过期”使用 `/api/oauth/points` 的 `expiringSoon`，不再扫描 ledger；规则抽屉/礼品解锁文案使用 `/api/oauth/points/rules`。
- **兑换记录**：详情使用 `/api/oauth/points/redemptions/{id}`，不逐页扫描列表；状态覆盖 `COMPLETED`、售后、退货、退款等 11 种。
- **兑换幂等**：`requestId` 按用户 + 礼品持久化，服务端永久幂等；成功后才清除。业务错误/网络失败保留，避免重复扣分。
- **兑换价格**：提交带 `expectedPoints`，等级/价格变化时服务端返回 `PRICE_CHANGED`，客户端提示并刷新。
- **库存**：礼品 `stock=0` 显示“已兑完”；`affordable` 本身不含库存判断。
- **手机号**：展示统一使用 `/api/oauth/userinfo` 的脱敏手机号，本地不持久化登录响应的完整手机号。
- **补录**：列表使用服务端 `pendingCount`/`canSubmit`/`maxPending`；私有凭证暂不在小程序内展示。
- **错误态**：主要页面断网/接口失败均提供重试；account-deletion 在状态未加载成功前不展示注销表单。

## 登录链路

1. 启动/进入页面 → `wx.login` → `POST /api/auth/wechat/miniprogram-login`（`clientId: wechat-mp-points`）；
2. 已绑定用户：直接获得 OAuth 双 Token，access 过期由 `utils/api.ts` 静默刷新重放一次；
3. 未绑定用户（新用户/微信占位号）：跳转登录页——「一键手机号」携带 phoneCode 一步完成；短信通道走 `POST /api/auth/wechat/bind`（需带 `allowAutoPassword: true`），绑定成功后重新静默登录换取 OAuth 双 Token（bind 返回的内部会话 token 不用于业务接口）；
4. bindToken 服务端有效期 1 小时；客户端临近过期会主动刷新，`send-code` 对无效 token 可能假成功，因此不在过期后继续使用。
