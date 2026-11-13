Component({
  options: {
    // 复用页面全局 .card / .ghost-btn 基础样式
    styleIsolation: "apply-shared",
  },

  properties: {
    message: {
      type: String,
      value: "加载失败，请稍后重试",
    },
    retryText: {
      type: String,
      value: "重试",
    },
    showRetry: {
      type: Boolean,
      value: true,
    },
  },

  methods: {
    onRetry() {
      this.triggerEvent("retry");
    },
  },
});
