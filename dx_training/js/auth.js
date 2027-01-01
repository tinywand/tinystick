/**
 * DX能力向上システム 認証・プロフィール管理モジュール（Supabase 連携）
 * - ログインはサーバー側2秒遅延＋IP監査ログつきの Edge Function（dx-login）経由で実行
 * - 新規登録はサーバー側2秒遅延＋IP単位10回/3日間ブロックつきの Edge Function（dx-register）経由で実行
 * - DB内部エラーや英語システムエラーをフロント画面へ一切露出しない
 * - 通信エラーとプロフィール未登録を厳密に区別し、再試行を可能にする
 */

import { supabase } from "./supabase-client.js?v=20270101d";

const LOGIN_ID_PATTERN = /^[a-z0-9]{4,24}$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_DISPLAY_NAME_LENGTH = 24;

const NETWORK_ERROR_MESSAGE =
  "通信エラーが発生しました。ネットワーク接続を確認して再度お試しください。";

const INTERNAL_ERROR_LEAK_PATTERN =
  /(pgrst|postgres|sqlstate|relation\s|column\s|function\s|schema\s|violates|syntax error|failed to fetch|networkerror|jwt|supabase|edge function|http\s+\d{3}|typeerror|referenceerror)/i;

/**
 * サーバー・DB由来のエラー文字列をサニタイズし、安全な日本語メッセージのみを返す
 * @param {unknown} rawMessage
 * @param {string} fallback
 * @returns {string}
 */
export function sanitizeUserError(rawMessage, fallback) {
  const text = String(rawMessage ?? "").trim();
  if (!text) return fallback;
  if (INTERNAL_ERROR_LEAK_PATTERN.test(text)) return fallback;
  // 日本語を含まない英語メッセージは内部エラーとみなして遮断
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
    msg.includes("fetch") ||
    err?.status === 0
  );
}

async function extractFunctionErrorMessage(data, error, fallback) {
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
      // JSON解析できない応答はフォールバック
    }
  }
  if (isLikelyNetworkError(error)) {
    return NETWORK_ERROR_MESSAGE;
  }
  return sanitizeUserError(error?.message, fallback);
}

export function normalizeLoginId(rawLoginId) {
  return String(rawLoginId ?? "").trim().toLowerCase();
}

export function validateLoginId(rawLoginId) {
  const loginId = normalizeLoginId(rawLoginId);
  if (!LOGIN_ID_PATTERN.test(loginId)) {
    return {
      ok: false,
      error: "ユーザーIDは半角英数字4〜24文字で入力してください。",
    };
  }
  return { ok: true, value: loginId };
}

export function validatePassword(rawPassword) {
  const password = String(rawPassword ?? "");
  if (password.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      error: `パスワードは${MIN_PASSWORD_LENGTH}文字以上で入力してください。`,
    };
  }
  if (password.length > 72) {
    return {
      ok: false,
      error: "パスワードは72文字以内で入力してください。",
    };
  }
  return { ok: true, value: password };
}

export function validateDisplayName(rawDisplayName) {
  const displayName = String(rawDisplayName ?? "").trim();
  if (!displayName) {
    return { ok: false, error: "表示用ネームを入力してください。" };
  }
  if (displayName.length > MAX_DISPLAY_NAME_LENGTH) {
    return {
      ok: false,
      error: `表示用ネームは${MAX_DISPLAY_NAME_LENGTH}文字以内で入力してください。`,
    };
  }
  return { ok: true, value: displayName };
}

/**
 * 次に割り当てられる「たなかのこぶんN」の初期表示名を取得する
 * @returns {Promise<string>}
 */
export async function getNextKobunDefaultName() {
  try {
    const { data, error } = await supabase.rpc("dx_peek_next_kobun_number");
    if (error || data === null || data === undefined) {
      return "たなかのこぶん1";
    }
    const num = Number(data);
    return Number.isFinite(num) && num >= 1 ? `たなかのこぶん${Math.floor(num)}` : "たなかのこぶん1";
  } catch (err) {
    console.error("getNextKobunDefaultName error:", err);
    return "たなかのこぶん1";
  }
}

/**
 * 現在ログイン中ユーザーの Auth ユーザーと dx_profiles を取得する
 * 通信エラーと「プロフィール未登録」を明確に区別して返す
 * @returns {Promise<{
 *   user: object | null,
 *   profile: { userId: string, loginId: string, displayName: string, groupName: string } | null,
 *   error: boolean,
 *   errorMessage?: string
 * }>}
 */
export async function getSessionAndProfile() {
  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) {
      console.error("getSession error:", sessionError);
      return {
        user: null,
        profile: null,
        error: true,
        errorMessage: NETWORK_ERROR_MESSAGE,
      };
    }

    if (!sessionData?.session) {
      return { user: null, profile: null, error: false };
    }

    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError) {
      console.error("getUser error:", userError);
      if (isLikelyNetworkError(userError)) {
        return {
          user: null,
          profile: null,
          error: true,
          errorMessage: NETWORK_ERROR_MESSAGE,
        };
      }
      // トークン期限切れ・削除済み等
      return { user: null, profile: null, error: false };
    }

    if (!userData?.user) {
      return { user: null, profile: null, error: false };
    }

    const user = userData.user;
    const { data: profileRow, error: profileError } = await supabase
      .from("dx_profiles")
      .select("user_id, login_id, display_name, group_name_snapshot")
      .eq("user_id", user.id)
      .maybeSingle();

    if (profileError) {
      console.error("dx_profiles fetch error:", profileError);
      return {
        user,
        profile: null,
        error: true,
        errorMessage: "利用者情報の取得中に通信エラーが発生しました。再試行してください。",
      };
    }

    if (!profileRow) {
      return { user, profile: null, error: false };
    }

    return {
      user,
      profile: {
        userId: profileRow.user_id,
        loginId: profileRow.login_id,
        displayName: profileRow.display_name,
        groupName: profileRow.group_name_snapshot,
      },
      error: false,
    };
  } catch (err) {
    console.error("getSessionAndProfile exception:", err);
    return {
      user: null,
      profile: null,
      error: true,
      errorMessage: NETWORK_ERROR_MESSAGE,
    };
  }
}

/**
 * Edge Function（dx-login）経由でID・パスワード認証する（サーバー側2秒遅延＋失敗ログ記録）
 * @param {string} rawLoginId
 * @param {string} rawPassword
 */
export async function loginWithPassword(rawLoginId, rawPassword) {
  const idCheck = validateLoginId(rawLoginId);
  if (!idCheck.ok) return { ok: false, error: idCheck.error };

  const pwCheck = validatePassword(rawPassword);
  if (!pwCheck.ok) return { ok: false, error: pwCheck.error };

  try {
    const { data, error } = await supabase.functions.invoke("dx-login", {
      body: {
        loginId: idCheck.value,
        password: pwCheck.value,
        source: "dx_training",
      },
    });

    if (error || !data?.success || !data?.session?.access_token || !data?.session?.refresh_token) {
      if (error) console.error("dx-login error:", error);
      const msg = await extractFunctionErrorMessage(
        data,
        error,
        "ユーザーIDまたはパスワードが正しくありません。"
      );
      return { ok: false, error: msg };
    }

    const { error: setSessionError } = await supabase.auth.setSession({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    });

    if (setSessionError) {
      console.error("setSession error:", setSessionError);
      return { ok: false, error: "ログイン状態の保存に失敗しました。再度お試しください。" };
    }

    const status = await getSessionAndProfile();
    if (status.error) {
      return {
        ok: false,
        retryable: true,
        error: status.errorMessage || NETWORK_ERROR_MESSAGE,
      };
    }

    return {
      ok: true,
      user: status.user,
      profile: status.profile,
      needsProfileSetup: !status.profile,
    };
  } catch (err) {
    console.error("loginWithPassword exception:", err);
    return {
      ok: false,
      error: NETWORK_ERROR_MESSAGE,
    };
  }
}

/**
 * 既存 transfer アカウントの初回ログイン時に表示用ネームを登録する（管理キー不要）
 * @param {{ displayName: string, useDefaultKobun: boolean }} params
 */
export async function setupProfileForExistingUser({ displayName, useDefaultKobun }) {
  if (!useDefaultKobun) {
    const nameCheck = validateDisplayName(displayName);
    if (!nameCheck.ok) return { ok: false, error: nameCheck.error };
  }

  try {
    const { data, error } = await supabase.rpc("dx_setup_profile", {
      p_display_name: useDefaultKobun ? "" : String(displayName ?? "").trim(),
      p_use_default_kobun: Boolean(useDefaultKobun),
    });

    if (error) {
      console.error("dx_setup_profile error:", error);
      const msg = isLikelyNetworkError(error)
        ? NETWORK_ERROR_MESSAGE
        : sanitizeUserError(error.message, "表示用ネームの登録に失敗しました。時間をおいてお試しください。");
      return { ok: false, error: msg };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      return { ok: false, error: "プロフィール登録結果を取得できませんでした。" };
    }

    return {
      ok: true,
      profile: {
        userId: row.user_id,
        loginId: row.login_id,
        displayName: row.display_name,
        groupName: row.group_name_snapshot,
      },
    };
  } catch (err) {
    console.error("setupProfileForExistingUser exception:", err);
    return { ok: false, error: NETWORK_ERROR_MESSAGE };
  }
}

/**
 * Edge Function（dx-register）を呼び出して新規登録し、そのままログインする
 * @param {{ loginId: string, password: string, passwordConfirm: string, displayName: string, useDefaultKobun: boolean, adminKey: string }} params
 */
export async function registerAccount({
  loginId,
  password,
  passwordConfirm,
  displayName,
  useDefaultKobun,
  adminKey,
}) {
  const idCheck = validateLoginId(loginId);
  if (!idCheck.ok) return { ok: false, error: idCheck.error };

  const pwCheck = validatePassword(password);
  if (!pwCheck.ok) return { ok: false, error: pwCheck.error };

  if (pwCheck.value !== String(passwordConfirm ?? "")) {
    return { ok: false, error: "確認用パスワードが一致しません。" };
  }

  if (!useDefaultKobun) {
    const nameCheck = validateDisplayName(displayName);
    if (!nameCheck.ok) return { ok: false, error: nameCheck.error };
  }

  const trimmedKey = String(adminKey ?? "").trim();
  if (!trimmedKey) {
    return { ok: false, error: "管理キーを入力してください。" };
  }

  try {
    const { data, error } = await supabase.functions.invoke("dx-register", {
      body: {
        loginId: idCheck.value,
        password: pwCheck.value,
        displayName: useDefaultKobun ? "" : String(displayName ?? "").trim(),
        useDefaultKobun: Boolean(useDefaultKobun),
        adminKey: trimmedKey,
      },
    });

    if (error || !data?.success) {
      if (error) console.error("dx-register error:", error);
      const msg = await extractFunctionErrorMessage(
        data,
        error,
        "新規登録処理に失敗しました。入力内容を確認してください。"
      );
      return { ok: false, error: msg };
    }

    // 登録成功後、そのままログイン状態にする
    const loginRes = await loginWithPassword(idCheck.value, pwCheck.value);
    if (!loginRes.ok) {
      return {
        ok: true,
        autoLoggedIn: false,
        displayName: data.displayName,
      };
    }

    return {
      ok: true,
      autoLoggedIn: true,
      profile: loginRes.profile,
      displayName: data.displayName,
    };
  } catch (err) {
    console.error("registerAccount exception:", err);
    return { ok: false, error: NETWORK_ERROR_MESSAGE };
  }
}

/**
 * ログアウトする
 */
export async function logout() {
  try {
    await supabase.auth.signOut();
  } catch (err) {
    console.error("logout error:", err);
  }
}

/**
 * 演習画面用：ログイン＆表示用ネーム登録済みであることを確認する
 * - 通信エラー時はログイン画面へ飛ばさず、再試行可能な結果を返す
 * - 未ログイン／表示用ネーム未設定時は入口画面へ遷移する
 * @param {string} redirectUrl
 * @returns {Promise<{ ok: true, profile: object } | { ok: false, reason: "network_error" | "unauthorized", error?: string }>}
 */
export async function requireAuthenticatedProfile(redirectUrl = "./index.html") {
  const status = await getSessionAndProfile();
  if (status.error) {
    return {
      ok: false,
      reason: "network_error",
      error: status.errorMessage || NETWORK_ERROR_MESSAGE,
    };
  }
  if (!status.user || !status.profile) {
    window.location.replace(redirectUrl);
    return { ok: false, reason: "unauthorized" };
  }
  return { ok: true, profile: status.profile };
}
