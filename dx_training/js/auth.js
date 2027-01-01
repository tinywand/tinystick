/**
 * 仮のユーザー管理モジュール（Supabase認証連動までの暫定実装）
 * 将来 Supabase Auth へ差し替える際も、公開関数のインターフェースを維持できるよう分離しています。
 */

const STORAGE_KEY_USER = "dx_training_current_user_v1";
const MAX_USERNAME_LENGTH = 24;

/**
 * 現在ログイン中（仮登録済み）のユーザー情報を取得する
 * @returns {{ id: string, username: string } | null}
 */
export function getCurrentUser() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_USER);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.id === "string" &&
      typeof parsed.username === "string" &&
      parsed.username.trim().length > 0
    ) {
      return {
        id: parsed.id,
        username: parsed.username.trim(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * ユーザー名のみで仮ログインする
 * @param {string} rawUsername
 * @returns {{ ok: boolean, user?: { id: string, username: string }, error?: string }}
 */
export function loginWithUsername(rawUsername) {
  const username = String(rawUsername ?? "").trim();
  if (!username) {
    return { ok: false, error: "ユーザー名を入力してください。" };
  }
  if (username.length > MAX_USERNAME_LENGTH) {
    return {
      ok: false,
      error: `ユーザー名は${MAX_USERNAME_LENGTH}文字以内で入力してください。`,
    };
  }

  const user = {
    id: `local:${username}`,
    username,
  };

  try {
    window.localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(user));
  } catch {
    return { ok: false, error: "ブラウザの保存領域にアクセスできませんでした。" };
  }

  return { ok: true, user };
}

/**
 * 仮ログイン状態を解除する
 */
export function logout() {
  try {
    window.localStorage.removeItem(STORAGE_KEY_USER);
  } catch {
    // ストレージ無効環境でも例外で止めない
  }
}

/**
 * ユーザー未設定なら入口画面へ遷移させる
 * @param {string} redirectUrl
 * @returns {{ id: string, username: string } | null}
 */
export function requireUser(redirectUrl = "./index.html") {
  const user = getCurrentUser();
  if (!user) {
    window.location.replace(redirectUrl);
    return null;
  }
  return user;
}
