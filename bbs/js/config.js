// =====================================================================
// tinywand BBS 接続設定
// Cloudflare Workers をデプロイしたら、API_BASE_URL に発行された URL を設定してください。
// 例: "https://tinywand-bbs-worker.your-name.workers.dev"
// =====================================================================

window.BBS_CONFIG = {
  // 末尾のスラッシュ "/" は付けないでください
  API_BASE_URL: "https://tinywand-bbs-worker.tinywand.workers.dev",

  // ローカル開発用フォールバック（localhost で開いた場合のみ使用）
  LOCAL_DEV_API_BASE_URL: "http://127.0.0.1:8787",

  getApiBase() {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get("api");
    if (fromQuery) {
      const cleaned = fromQuery.replace(/\/+$/, "");
      try {
        localStorage.setItem("tinywand_bbs_api_base", cleaned);
      } catch {
        // ignore storage errors
      }
      return cleaned;
    }

    if (this.API_BASE_URL) {
      return this.API_BASE_URL.replace(/\/+$/, "");
    }

    try {
      const saved = localStorage.getItem("tinywand_bbs_api_base");
      if (saved) return saved.replace(/\/+$/, "");
    } catch {
      // ignore storage errors
    }

    if (
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1"
    ) {
      return this.LOCAL_DEV_API_BASE_URL;
    }

    return "";
  },

  setApiBaseOverride(url) {
    const cleaned = String(url || "").trim().replace(/\/+$/, "");
    try {
      if (cleaned) {
        localStorage.setItem("tinywand_bbs_api_base", cleaned);
      } else {
        localStorage.removeItem("tinywand_bbs_api_base");
      }
    } catch {
      // ignore
    }
    return cleaned;
  }
};
