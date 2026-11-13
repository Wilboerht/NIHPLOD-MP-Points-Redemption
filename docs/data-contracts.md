# 数据源契约（小程序）

小程序只消费官网 OAuth/认证端点。以下为当前权威来源与客户端约定，改动接口时同步更新 `miniprogram/utils/types.ts`。

| 数据 | 权威来源 | 客户端约定 / 兜底 |
| --- | --- | --- |
| 积分余额、即将过期 | `GET /api/oauth/points` 的 `available`、`expiringSoon` | `available` 可为负；`frozen`/`nextReleaseAt` 已废弃，不展示；不再用 ledger 自行推算过期 |
| 积分流水 | `GET /api/oauth/points/ledger?offset=` | 近一年、每页 20、`reference` 用于复制；类型包含 `REDEEM_REFUND` |
| 积分规则 | `GET /api/oauth/points/rules` | 获取比例/有效期/等级门槛/兑礼率/生日积分；接口失败只显示通用说明，不写死数字 |
| 礼品 | `GET /api/oauth/points/gifts` | `stock=0` 显示已兑完；`affordable` 不含库存；列表页不把完整 `detail` 放进 setData |
| 购买链接 | `gifts[].detail.purchaseLinks[].jump` | `jump` 为权威；无条件短链优先、appId+path 次之、最后复制网页；`origin` 服务端已兜底“法国” |
| 兑换 | `POST /api/oauth/points/redeem` | 传 `{productId,addressId,requestId,expectedPoints}`；`requestId` 永久幂等，成功后才清除；处理 `duplicated`/`PRICE_CHANGED`/`REDEMPTION_LIMIT_REACHED` |
| 兑换记录 | `GET /api/oauth/points/redemptions?offset=` | 列表用于首屏/分页；状态 11 种 |
| 兑换详情 | `GET /api/oauth/points/redemptions/{id}` | 详情页优先使用；列表缓存只用于图片兜底 |
| 物流 | `GET /api/oauth/points/redemptions/{id}/tracking` | `supported=false`/`NO_WAYBILL` 按提示展示，可重试 |
| 收货地址 | `/api/oauth/addresses` | `region` 为自由字符串，仅在可拆 3 段时回填 picker；最多 20 条；默认地址由服务端保证 |
| 会员 | `GET /api/oauth/membership` | 等级名称/门槛/权益/`nextLevel.progress` 以服务端为准；卡面图/hex 主题色为客户端展示配置 |
| 用户资料 | `GET /api/oauth/userinfo` | `phone`/`phone_number` 已脱敏；`gender` 原样返回，页面归一化；不持久化登录完整手机号 |
| 消费补录 | `/api/oauth/spent-adjustments` | 列表含 `pendingCount`/`canSubmit`/`maxPending`；提交 `requestId` 无 TTL；凭证上传返回 `{url,private}`，私有图暂不展示 |
| 账号注销 | `/api/oauth/account/deletion` | 状态加载成功前不展示注销表单；冷静期/撤回以服务端为准 |
| 安全中心 | `/api/oauth/security/*` | 需 `security:manage`；`identities.isCurrentLogin` 优先，旧服务端回退 `mpClientId`；`mpClientId=null` 保守禁止解绑 |
| 测肤 | `GET /api/oauth/skin-test-usage` | `usage:null` fail-soft；`todayCheckedIn` 可能缺失；旧版 `remaining` 缺失时用累计上限兜底 |
| 绑定 | `POST /api/auth/wechat/*` | 短信绑定必须带 `allowAutoPassword:true`；bindToken 1h；`WECHAT_ALREADY_BOUND` 退回静默登录 |
| 订阅 | 官网 env + 微信模板 | 官网与小程序模板 ID 必须一致；模板未配置时 fail-soft |

## 服务端改动依赖

- `GET /api/oauth/points/redemptions` 与 `/{id}` 返回 `productId`；详情返回 `image`。
- 兑换错误映射包含 `ACCOUNT_DISABLED`（403）。
- 补录列表返回 `pendingCount`/`canSubmit`/`maxPending`。
- 新增 `GET /api/oauth/points/rules`。
- 安全身份返回 `isCurrentLogin`。
- 部署配置：补两个订阅模板 env；给积分小程序补 `security:manage` scope。
