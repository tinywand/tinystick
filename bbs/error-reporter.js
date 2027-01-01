/**
 * tinywand BBS サイト共通エラー自動送信スクリプト（任意読み込み・切り離し自由）
 *
 * 使い方（他のページでエラーをBBSの「ログ」板へ自動送信したい場合のみ、以下を1行追加）:
 *   <script src="/bbs/error-reporter.js" data-source="transfer" defer></script>
 *   （必要なら data-api="https://tinywand-bbs-worker.xxxx.workers.dev" でAPI先を明示可）
 */
(function () {
  "use strict";

  const currentScript = document.currentScript;
  const sourceName =
    (currentScript && currentScript.getAttribute("data-source")) ||
    window.location.pathname ||
    "site";
  const explicitApi =
    (currentScript && currentScript.getAttribute("data-api")) || "";

  let sending = false;

  function resolveApiBase() {
    if (explicitApi) return explicitApi.replace(/\/+$/, "");
    if (window.BBS_CONFIG && typeof window.BBS_CONFIG.getApiBase === "function") {
      return window.BBS_CONFIG.getApiBase();
    }
    try {
      const saved = localStorage.getItem("tinywand_bbs_api_base");
      if (saved) return saved.replace(/\/+$/, "");
    } catch {
      // ignore
    }
    return "";
  }

  function report(level, message, stack) {
    const base = resolveApiBase();
    if (!base || sending) return;
    sending = true;
    try {
      fetch(`${base}/api/logs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: sourceName,
          level,
          message: String(message || "Unknown error"),
          stack: stack ? String(stack) : "",
          url: window.location.href,
          userAgent: navigator.userAgent
        }),
        keepalive: true
      }).catch(() => {});
    } catch {
      // ignore
    } finally {
      setTimeout(() => {
        sending = false;
      }, 1000);
    }
  }

  window.addEventListener("error", (event) => {
    if (!event) return;
    report(
      "error",
      event.message || "Unhandled error",
      (event.error && event.error.stack) ||
        `${event.filename || ""}:${event.lineno || 0}:${event.colno || 0}`
    );
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event && event.reason;
    report(
      "unhandledrejection",
      reason && reason.message ? reason.message : String(reason || "Promise rejected"),
      reason && reason.stack ? reason.stack : ""
    );
  });

  window.TINYWAND_BBS_REPORT_ERROR = function (message, stack = "", level = "error") {
    report(level, message, stack);
  };
})();
