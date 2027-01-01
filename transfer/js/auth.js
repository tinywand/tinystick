import { supabase } from "./supabase-client.js?v=20270101c";

const loginForm = document.getElementById("loginForm");
const loginButton = document.getElementById("loginButton");
const message = document.getElementById("message");

const NETWORK_ERROR_MESSAGE =
  "通信エラーが発生しました。ネットワーク接続を確認して再度お試しください。";

const INTERNAL_ERROR_LEAK_PATTERN =
  /(pgrst|postgres|sqlstate|relation\s|column\s|function\s|schema\s|violates|syntax error|failed to fetch|networkerror|jwt|supabase|edge function|http\s+\d{3}|typeerror|referenceerror)/i;

function sanitizeUserError(rawMessage, fallback) {
  const text = String(rawMessage ?? "").trim();
  if (!text) return fallback;
  if (INTERNAL_ERROR_LEAK_PATTERN.test(text)) return fallback;
  if (!/[ぁ-んァ-ヶ一-龠]/.test(text)) return fallback;
  if (text.length > 160) return fallback;
  return text;
}

function isLikelyNetworkError(err) {
  const msg = String(err?.message ?? err ?? "").toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("network") ||
    msg.includes("load failed") ||
    err?.status === 0
  );
}

async function extractFunctionError(data, error, fallback) {
  if (data && typeof data.error === "string") {
    return sanitizeUserError(data.error, fallback);
  }
  if (error?.context && typeof error.context.json === "function") {
    try {
      const body = await error.context.json();
      if (body && typeof body.error === "string") {
        return sanitizeUserError(body.error, fallback);
      }
    } catch {
      // JSON解析失敗時はフォールバック
    }
  }
  if (isLikelyNetworkError(error)) {
    return NETWORK_ERROR_MESSAGE;
  }
  return sanitizeUserError(error?.message, fallback);
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  loginButton.disabled = true;
  message.textContent = "認証中です...";

  try {
    const username = document.getElementById("username").value.trim().toLowerCase();
    const password = document.getElementById("password").value;

    // ID形式チェック
    if (!/^[a-z0-9]{4,24}$/.test(username)) {
      throw new Error("IDは英数字4～24文字で入力してください");
    }

    // パスワードチェック
    if (password.length < 8) {
      throw new Error("パスワードは8文字以上です");
    }

    // サーバー側2秒遅延＋失敗監査ログつきの共通ログイン Edge Function を呼び出す
    const { data, error } = await supabase.functions.invoke("dx-login", {
      body: {
        loginId: username,
        password,
        source: "transfer",
      },
    });

    if (error || !data?.success || !data?.session?.access_token || !data?.session?.refresh_token) {
      if (error) console.error("transfer dx-login error:", error);
      const safeMsg = await extractFunctionError(
        data,
        error,
        "IDまたはパスワードが正しくありません"
      );
      throw new Error(safeMsg);
    }

    const { error: setSessionError } = await supabase.auth.setSession({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    });

    if (setSessionError) {
      console.error("transfer setSession error:", setSessionError);
      throw new Error("ログイン状態の保存に失敗しました。再度お試しください");
    }

    // 認証済みユーザーを再確認
    const { data: verified, error: verifyError } = await supabase.auth.getUser();
    if (verifyError || !verified?.user) {
      console.error("transfer getUser verify error:", verifyError);
      throw new Error("ログイン状態を確認できませんでした");
    }

    message.textContent = "ログインに成功しました。";
    window.location.replace("./index.html");
  } catch (error) {
    console.error("transfer login error:", error);
    if (isLikelyNetworkError(error)) {
      message.textContent = NETWORK_ERROR_MESSAGE;
    } else {
      message.textContent = sanitizeUserError(
        error?.message,
        "認証処理に失敗しました。時間をおいて再度お試しください。"
      );
    }
  } finally {
    loginButton.disabled = false;
  }
});
