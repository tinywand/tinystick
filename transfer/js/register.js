import { supabase } from "./supabase-client.js?v=20270101c";

// HTML要素
const form = document.getElementById("registerForm");
const button = document.getElementById("registerButton");
const message = document.getElementById("message");

const FAILURE_DELAY_MS = 2000;
const NETWORK_ERROR_MESSAGE =
  "通信エラーが発生しました。ネットワーク接続を確認して再度お試しください。";

const INTERNAL_ERROR_LEAK_PATTERN =
  /(pgrst|postgres|sqlstate|relation\s|column\s|function\s|schema\s|violates|syntax error|failed to fetch|networkerror|jwt|supabase|edge function|http\s+\d{3}|typeerror|referenceerror)/i;

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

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

// 登録処理
form.addEventListener("submit", async (event) => {
  event.preventDefault();

  button.disabled = true;
  message.textContent = "登録処理中です...";

  const startedAt = performance.now();

  try {
    const username = document.getElementById("username").value.trim().toLowerCase();
    const password = document.getElementById("password").value;
    const passwordConfirm = document.getElementById("passwordConfirm").value;
    const registrationCode = document.getElementById("registrationCode").value;

    // ID確認
    if (!/^[a-z0-9]{4,24}$/.test(username)) {
      throw new Error("IDは英数字4～24文字で入力してください");
    }

    // パスワード確認
    if (password.length < 8) {
      throw new Error("パスワードは8文字以上にしてください");
    }

    if (password !== passwordConfirm) {
      throw new Error("確認用パスワードが一致しません");
    }

    // Supabase Edge Functionを呼び出す
    const { data, error } = await supabase.functions.invoke("transfer-register", {
      body: {
        username,
        password,
        registrationCode,
      },
    });

    if (error || !data?.success) {
      if (error) console.error("transfer-register error:", error);
      const safeMsg = await extractFunctionError(
        data,
        error,
        "ユーザー登録に失敗しました。入力内容を確認してください。"
      );
      throw new Error(safeMsg);
    }

    message.textContent = "登録が完了しました。ログイン画面へ移動します。";
    form.reset();

    // 2秒後にログイン画面へ
    setTimeout(() => {
      window.location.href = "./login.html";
    }, 2000);
  } catch (error) {
    console.error("transfer register error:", error);
    // 失敗時は最低2秒待機して総当たり試行を抑制
    const remaining = FAILURE_DELAY_MS - (performance.now() - startedAt);
    if (remaining > 0) {
      await sleep(remaining);
    }

    if (isLikelyNetworkError(error)) {
      message.textContent = NETWORK_ERROR_MESSAGE;
    } else {
      message.textContent = sanitizeUserError(
        error?.message,
        "登録処理に失敗しました。時間をおいて再度お試しください。"
      );
    }
  } finally {
    button.disabled = false;
  }
});
