(function () {
  "use strict";

  let isReportingError = false;

  function getBase() {
    return window.BBS_CONFIG ? window.BBS_CONFIG.getApiBase() : "";
  }

  async function request(path, options = {}) {
    const base = getBase();
    if (!base) {
      const err = new Error("API接続先（Cloudflare Workers のURL）が未設定です。");
      err.code = "API_NOT_CONFIGURED";
      throw err;
    }

    const headers = { ...(options.headers || {}) };
    if (options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }

    let res;
    try {
      res = await fetch(`${base}${path}`, {
        method: options.method || "GET",
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined
      });
    } catch (networkErr) {
      const err = new Error(
        `サーバーに接続できませんでした（${networkErr.message || "ネットワークエラー"}）`
      );
      err.code = "NETWORK_ERROR";
      throw err;
    }

    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (!res.ok || (data && data.ok === false)) {
      const err = new Error(
        (data && data.error) || `HTTPエラー (${res.status})`
      );
      err.status = res.status;
      err.code = (data && data.code) || "HTTP_ERROR";
      if (res.status >= 500 && path !== "/api/logs") {
        sendErrorLog({
          source: "bbs-frontend",
          level: "api_error",
          message: `${options.method || "GET"} ${path} -> ${res.status}: ${err.message}`
        });
      }
      throw err;
    }

    return data;
  }

  async function sendErrorLog(payload) {
    const base = getBase();
    if (!base || isReportingError) return;
    isReportingError = true;
    try {
      await fetch(`${base}/api/logs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: payload.source || "bbs-frontend",
          level: payload.level || "error",
          message: String(payload.message || "Unknown error"),
          stack: payload.stack ? String(payload.stack) : "",
          url: window.location.href,
          userAgent: navigator.userAgent
        }),
        keepalive: true
      });
    } catch {
      // ログ送信自身の失敗は無視して無限ループを防止
    } finally {
      isReportingError = false;
    }
  }

  window.BBS_API = {
    getBase,
    request,
    sendErrorLog,
    getHealth() {
      return request("/api/health");
    },
    getBoards() {
      return request("/api/boards");
    },
    getBoard(slug, params = {}) {
      const qs = new URLSearchParams();
      if (params.mode) qs.set("mode", params.mode);
      if (params.archived) qs.set("archived", "1");
      if (params.q) qs.set("q", params.q);
      const qStr = qs.toString();
      return request(`/api/boards/${encodeURIComponent(slug)}${qStr ? `?${qStr}` : ""}`);
    },
    getThread(threadId, params = {}) {
      const qs = new URLSearchParams();
      if (params.range) qs.set("range", params.range);
      if (params.after !== undefined && params.after !== null) {
        qs.set("after", String(params.after));
      }
      const qStr = qs.toString();
      return request(`/api/threads/${encodeURIComponent(threadId)}${qStr ? `?${qStr}` : ""}`);
    },
    createThread(slug, payload) {
      return request(`/api/boards/${encodeURIComponent(slug)}/threads`, {
        method: "POST",
        body: payload
      });
    },
    createPost(threadId, payload) {
      return request(`/api/threads/${encodeURIComponent(threadId)}/posts`, {
        method: "POST",
        body: payload
      });
    }
  };
})();
