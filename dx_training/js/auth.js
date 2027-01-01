/**
 * DX能力向上システム 認証・プロフィール管理モジュール（Supabase Auth 連携）
 * - transfer/ と同一の内部メールアドレス方式（<loginId>@users.tinywand.invalid）を使用
 * - 既存 transfer/ アカウントでもログイン可能（初回のみ管理キー不要で表示用ネームを設定）
 * - 新規登録は管理キー検証つき Edge Function（dx-register）経由で実行
 */

import { supabase } from "./supabase-client.js?v=20270101";

const LOGIN_ID_PATTERN = /^[a-z0-9]{4,24}$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_DISPLAY_NAME_LENGTH = 24;

export function normalizeLoginId(rawLoginId) {
  return String(rawLoginId ?? "").trim().toLowerCase();
}

export function buildInternalEmail(loginId) {
  return `${normalizeLoginId(loginId)}@users.tinywand.invalid`;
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
  } catch {
    return "たなかのこぶん1";
  }
}

/**
 * 現在ログイン中ユーザーの Auth ユーザーと dx_profiles を取得する
 * @returns {Promise<{ user: object | null, profile: { userId: string, loginId: string, displayName: string, groupName: string } | null }>}
 */
export async function getSessionAndProfile() {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData?.user) {
    return { user: null, profile: null };
  }

  const user = userData.user;
  const { data: profileRow, error: profileError } = await supabase
    .from("dx_profiles")
    .select("user_id, login_id, display_name, group_name_snapshot")
    .eq("user_id", user.id)
    .maybeSingle();

  if (profileError || !profileRow) {
    return { user, profile: null };
  }

  return {
    user,
    profile: {
      userId: profileRow.user_id,
      loginId: profileRow.login_id,
      displayName: profileRow.display_name,
      groupName: profileRow.group_name_snapshot,
    },
  };
}

/**
 * ID・パスワードでログインする（transfer アカウント共用可）
 * @param {string} rawLoginId
 * @param {string} rawPassword
 */
export async function loginWithPassword(rawLoginId, rawPassword) {
  const idCheck = validateLoginId(rawLoginId);
  if (!idCheck.ok) return { ok: false, error: idCheck.error };

  const pwCheck = validatePassword(rawPassword);
  if (!pwCheck.ok) return { ok: false, error: pwCheck.error };

  const email = buildInternalEmail(idCheck.value);
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password: pwCheck.value,
  });

  if (error || !data?.user) {
    return { ok: false, error: "ユーザーIDまたはパスワードが正しくありません。" };
  }

  const { profile } = await getSessionAndProfile();
  return {
    ok: true,
    user: data.user,
    profile,
    needsProfileSetup: !profile,
  };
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

  const { data, error } = await supabase.rpc("dx_setup_profile", {
    p_display_name: useDefaultKobun ? "" : String(displayName ?? "").trim(),
    p_use_default_kobun: Boolean(useDefaultKobun),
  });

  if (error) {
    return {
      ok: false,
      error: error.message || "表示用ネームの登録に失敗しました。",
    };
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

  const { data, error } = await supabase.functions.invoke("dx-register", {
    body: {
      loginId: idCheck.value,
      password: pwCheck.value,
      displayName: useDefaultKobun ? "" : String(displayName ?? "").trim(),
      useDefaultKobun: Boolean(useDefaultKobun),
      adminKey: trimmedKey,
    },
  });

  if (error) {
    let serverMessage = data?.error || "";
    if (!serverMessage && error.context && typeof error.context.json === "function") {
      try {
        const body = await error.context.json();
        if (body && typeof body.error === "string") {
          serverMessage = body.error;
        }
      } catch {
        // JSON解析できない場合はフォールバック
      }
    }
    return {
      ok: false,
      error: serverMessage || error.message || "新規登録処理に失敗しました。",
    };
  }

  if (!data?.success) {
    return {
      ok: false,
      error: data?.error || "新規登録に失敗しました。",
    };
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
}

/**
 * ログアウトする
 */
export async function logout() {
  try {
    await supabase.auth.signOut();
  } catch {
    // 通信失敗時も遷移を妨げない
  }
}

/**
 * 演習画面用：ログイン＆表示用ネーム登録済みであることを保証する
 * 未ログインまたは表示用ネーム未設定なら入口画面へ戻す
 * @param {string} redirectUrl
 * @returns {Promise<{ userId: string, loginId: string, displayName: string, groupName: string } | null>}
 */
export async function requireAuthenticatedProfile(redirectUrl = "./index.html") {
  const { user, profile } = await getSessionAndProfile();
  if (!user || !profile) {
    window.location.replace(redirectUrl);
    return null;
  }
  return profile;
}
