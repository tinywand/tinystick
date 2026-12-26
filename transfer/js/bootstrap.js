import { supabase } from "./supabase-client.js?v=20261226a";

const ASSET_VERSION = "20261226a";
const THEME_KEY = "tinywand_transfer_theme";

const workspace =
  document.querySelector(".workspace");

const systemStatus =
  document.getElementById("systemStatus");

const userPanel =
  document.getElementById("userPanel");

const currentUser =
  document.getElementById("currentUser");

const logoutButton =
  document.getElementById("logoutButton");

const themeToggle =
  document.getElementById("themeToggle");

// ======================================
// テーマ切り替え（ライト / ダーク）
// ======================================

function applyTheme(theme) {
  const isDark = theme === "dark";

  if (isDark) {
    document.documentElement.dataset.theme = "dark";
  } else {
    delete document.documentElement.dataset.theme;
  }

  if (themeToggle) {
    themeToggle.textContent = isDark ? "☀ ライト" : "🌙 ダーク";
    themeToggle.setAttribute(
      "aria-label",
      isDark ? "ライトモードに切り替え" : "ダークモードに切り替え"
    );
  }
}

function setupThemeToggle() {
  let saved = "light";
  try {
    saved = localStorage.getItem(THEME_KEY) || "light";
  } catch {}

  applyTheme(saved);

  themeToggle?.addEventListener("click", () => {
    const next =
      document.documentElement.dataset.theme === "dark"
        ? "light"
        : "dark";

    applyTheme(next);

    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {}
  });
}

// ======================================
// 画面メッセージ
// ======================================

function showStatus(message, isError = false) {

  if (!systemStatus) {
    console.error("systemStatusが見つかりません");
    return;
  }

  systemStatus.textContent = message;
  systemStatus.style.color = isError ? "" : "var(--text-muted)";
}

// ======================================
// ログアウト処理
// ======================================

async function logout() {

  logoutButton.disabled = true;

  showStatus("ログアウトしています...");

  try {

    const { error } =
      await supabase.auth.signOut();

    if (error) {
      throw error;
    }

    window.location.replace("./login.html");

  } catch (error) {

    showStatus(
      "ログアウトに失敗しました。もう一度お試しください。",
      true
    );

    console.error("ログアウトエラー:", error);

    logoutButton.disabled = false;
  }
}

// ======================================
// 初期化
// ======================================

async function initialize() {

  setupThemeToggle();

  try {

    showStatus("ログイン状態を確認しています...");

    const { data: sessionData, error: sessionError } =
      await supabase.auth.getSession();

    if (sessionError) {
      throw sessionError;
    }

    if (!sessionData.session) {
      window.location.replace("./login.html");
      return;
    }

    const { data, error } =
      await supabase.auth.getUser();

    if (error) {
      if (
        error.name === "AuthSessionMissingError" ||
        error.status === 401 ||
        error.status === 403
      ) {
        window.location.replace("./login.html");
        return;
      }

      throw error;
    }

    if (!data.user) {
      window.location.replace("./login.html");
      return;
    }

    // ユーザー名を表示
    const username =
      data.user.email?.split("@")[0] || "ユーザー";

    currentUser.textContent =
      "ログイン中：" + username;

    userPanel.hidden = false;

    // ログアウトボタン
    logoutButton.addEventListener(
      "click",
      logout
    );

    showStatus("編集画面を読み込んでいます...");

    // app.jsを読み込む
    const script =
      document.createElement("script");

    script.src = `./js/app.js?v=${ASSET_VERSION}`;

    script.onload = () => {

      workspace.hidden = false;

      showStatus("");

      console.info(
        "Tinywand Transfer initialized"
      );
    };

    script.onerror = () => {

      showStatus(
        "編集画面の読み込みに失敗しました。ページを再読み込みしてください。",
        true
      );

      console.error(
        "app.jsの読み込みに失敗しました"
      );
    };

    document.body.appendChild(script);

  } catch (error) {

    showStatus(
      "認証確認中にエラーが発生しました。通信状態を確認してください。",
      true
    );

    console.error(
      "認証エラー:",
      error
    );
  }
}

initialize();
