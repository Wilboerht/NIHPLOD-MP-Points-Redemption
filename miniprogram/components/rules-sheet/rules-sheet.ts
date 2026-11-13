/**
 * 积分规则半屏抽屉（「我的」与「积分」页共用）
 *
 * 规则来自服务端 /api/oauth/points/rules；接口异常时只展示通用说明，
 * 不在客户端写死等级门槛/兑礼率/有效期，避免运营规则调整后漂移。
 */
import { formatPoints } from "../../utils/format";
import { getPointsRules } from "../../utils/store";

const FALLBACK_RULES = ["积分获取、有效期、等级门槛与兑礼率以会员权益页及官网最新规则为准"];

/** 关闭动画 timer 不放进 data，避免 Timeout 对象被序列化 */
const closeTimers = new WeakMap<object, ReturnType<typeof setTimeout>>();

Component({
  data: {
    open: false,
    closing: false,
    loading: false,
    rules: FALLBACK_RULES,
  },

  lifetimes: {
    detached() {
      const timer = closeTimers.get(this);
      if (timer) clearTimeout(timer);
      closeTimers.delete(this);
    },
  },

  methods: {
    /** 供页面 selectComponent 调用 */
    show() {
      const timer = closeTimers.get(this);
      if (timer) clearTimeout(timer);
      closeTimers.delete(this);
      this.setData({ open: true, closing: false });
      void this.loadRules();
    },

    /** 收起（播放动画后移除节点） */
    close() {
      if (!this.data.open || this.data.closing) return;
      this.setData({ closing: true });
      const timer = closeTimers.get(this);
      if (timer) clearTimeout(timer);
      closeTimers.set(
        this,
        setTimeout(() => {
          closeTimers.delete(this);
          this.setData({ open: false, closing: false });
        }, 220)
      );
    },

    async loadRules() {
      this.setData({ loading: true });
      try {
        const rules = await getPointsRules();
        const lines: string[] = [
          `消费 ${rules.earnYuanPerPoint} 元 = 1 积分`,
          `积分有效期 ${rules.expiryMonths} 个月，过期自动失效`,
        ];
        const redeemLevels = rules.levels.filter((level) => level.redeemRate !== null);
        if (redeemLevels.length > 0) {
          lines.push(
            `积分兑礼：${redeemLevels
              .map((level) => `${level.name} 1:${level.redeemRate}`)
              .join("；")}`
          );
        }
        const thresholds = rules.levels
          .filter((level) => level.minSpent > 0)
          .map((level) => `${level.name}满 ¥${formatPoints(level.minSpent)}`)
          .join(" / ");
        if (thresholds) lines.push(`等级升级：${thresholds}`);
        lines.push("积分不可转让、不可兑换现金；具体以官网最新规则为准");
        this.setData({ rules: lines, loading: false });
      } catch {
        this.setData({ rules: FALLBACK_RULES, loading: false });
      }
    },

    /** 阻止抽屉/遮罩区域触摸滚动穿透 */
    noop() {},
  },
});
