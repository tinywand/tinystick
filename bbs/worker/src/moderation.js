import {
  generateTripcode,
  getSecret,
  normalizeLineEndings,
  sanitizeNameSymbols,
  sha256Hex,
  timingSafeEqual
} from "./utils.js";

export const LIMITS = {
  NAME_MAX: 64,
  MAIL_MAX: 64,
  TITLE_MAX: 64,
  BODY_MAX: 4000,
  BODY_MAX_LINES: 60
};

export function validatePostInput({ title, name, mail, body, requireTitle }) {
  const cleanTitle = title !== undefined ? String(title).trim() : "";
  const cleanName = name !== undefined ? String(name).trim() : "";
  const cleanMail = mail !== undefined ? String(mail).trim() : "";
  const cleanBody = normalizeLineEndings(body || "").replace(/[ \t]+\n/g, "\n").trimEnd();

  if (requireTitle) {
    if (!cleanTitle) {
      return { ok: false, error: "ERROR: スレッドタイトルを入力してください。" };
    }
    if (cleanTitle.length > LIMITS.TITLE_MAX) {
      return {
        ok: false,
        error: `ERROR: スレッドタイトルは${LIMITS.TITLE_MAX}文字以内で入力してください。`
      };
    }
    if (cleanTitle.includes("\n")) {
      return { ok: false, error: "ERROR: スレッドタイトルに改行は使えません。" };
    }
  }

  if (cleanName.length > LIMITS.NAME_MAX) {
    return {
      ok: false,
      error: `ERROR: 名前は${LIMITS.NAME_MAX}文字以内で入力してください。`
    };
  }

  if (cleanMail.length > LIMITS.MAIL_MAX) {
    return {
      ok: false,
      error: `ERROR: メール欄は${LIMITS.MAIL_MAX}文字以内で入力してください。`
    };
  }

  if (!cleanBody || !cleanBody.trim()) {
    return { ok: false, error: "ERROR: 本文がありません。" };
  }

  if (cleanBody.length > LIMITS.BODY_MAX) {
    return {
      ok: false,
      error: `ERROR: 本文が長すぎます（最大${LIMITS.BODY_MAX}文字）。`
    };
  }

  const lineCount = cleanBody.split("\n").length;
  if (lineCount > LIMITS.BODY_MAX_LINES) {
    return {
      ok: false,
      error: `ERROR: 本文の行数が多すぎます（最大${LIMITS.BODY_MAX_LINES}行）。`
    };
  }

  return {
    ok: true,
    title: cleanTitle,
    name: cleanName,
    mail: cleanMail,
    body: cleanBody
  };
}

/**
 * 名前欄の解析（デフォルト名 / トリップ / 管理人キャップ）
 */
export async function resolveNameIdentity(rawName, defaultName, db, env) {
  const trimmed = String(rawName || "").trim();
  if (!trimmed) {
    return {
      name: defaultName || "風吹けば名無し",
      trip: "",
      capLabel: "",
      capColor: "",
      hideId: false
    };
  }

  const hashIdx = trimmed.indexOf("#");
  if (hashIdx === -1) {
    return {
      name: sanitizeNameSymbols(trimmed),
      trip: "",
      capLabel: "",
      capColor: "",
      hideId: false
    };
  }

  const baseName = sanitizeNameSymbols(trimmed.slice(0, hashIdx).trim());
  const rawKey = trimmed.slice(hashIdx + 1);

  if (!rawKey) {
    return {
      name: baseName || defaultName || "風吹けば名無し",
      trip: "",
      capLabel: "",
      capColor: "",
      hideId: false
    };
  }

  // 1. 環境変数シークレット ADMIN_CAP_KEY による管理人キャップ
  if (env.ADMIN_CAP_KEY && timingSafeEqual(rawKey, env.ADMIN_CAP_KEY)) {
    return {
      name: baseName,
      trip: "",
      capLabel: "管理人 ★",
      capColor: "#B00020",
      hideId: true
    };
  }

  // 2. D1 caps テーブルに登録されたキャップ照合
  const keyHash = await sha256Hex(`cap:${getSecret(env)}:${rawKey}`);
  const cap = await db
    .prepare(
      "SELECT display_name, color, hide_id FROM caps WHERE key_hash = ? LIMIT 1"
    )
    .bind(keyHash)
    .first();

  if (cap) {
    return {
      name: baseName,
      trip: "",
      capLabel: cap.display_name,
      capColor: cap.color || "#B00020",
      hideId: Boolean(cap.hide_id)
    };
  }

  // 3. 通常トリップ変換（旧2ch準拠: #key のみなら名無しを付けずトリップのみ表示）
  const trip = await generateTripcode(rawKey);
  return {
    name: baseName,
    trip,
    capLabel: "",
    capColor: "",
    hideId: false
  };
}

export async function checkIpBanned(db, ipHash, now = Date.now()) {
  const row = await db
    .prepare("SELECT reason, expires_at FROM banned_ips WHERE ip_hash = ? LIMIT 1")
    .bind(ipHash)
    .first();

  if (!row) return { banned: false };
  if (row.expires_at !== null && Number(row.expires_at) <= now) {
    await db.prepare("DELETE FROM banned_ips WHERE ip_hash = ?").bind(ipHash).run();
    return { banned: false };
  }
  return {
    banned: true,
    reason: row.reason || "あなたのホストは規制されています。"
  };
}

export async function checkNgWords(db, texts) {
  const { results } = await db
    .prepare("SELECT word, is_regex FROM ng_words")
    .all();

  if (!results || results.length === 0) return { blocked: false };

  const joined = texts.filter(Boolean).join("\n");
  const lowerJoined = joined.toLowerCase();

  for (const row of results) {
    const word = String(row.word || "");
    if (!word) continue;
    if (Number(row.is_regex) === 1) {
      try {
        const re = new RegExp(word, "i");
        if (re.test(joined)) {
          return {
            blocked: true,
            error: "ERROR: 書き込みに規制ワード（NGワード）が含まれています。"
          };
        }
      } catch {
        // 無効な正規表現は無視
      }
    } else if (lowerJoined.includes(word.toLowerCase())) {
      return {
        blocked: true,
        error: "ERROR: 書き込みに規制ワード（NGワード）が含まれています。"
      };
    }
  }
  return { blocked: false };
}

export async function checkAndTouchRateLimit(
  db,
  { type, ipHash, bodyHash, cooldownSec, now = Date.now() }
) {
  const key = `${type}:${ipHash}`;
  const row = await db
    .prepare("SELECT last_at, meta FROM rate_limits WHERE key = ? LIMIT 1")
    .bind(key)
    .first();

  if (row) {
    const elapsedMs = now - Number(row.last_at);
    if (cooldownSec > 0 && elapsedMs < cooldownSec * 1000) {
      const waitSec = Math.ceil((cooldownSec * 1000 - elapsedMs) / 1000);
      return {
        allowed: false,
        error:
          type === "thread"
            ? `ERROR: スレッド作成の間隔が短すぎます。あと${waitSec}秒お待ちください。`
            : `ERROR: 連続投稿は禁止されています。あと${waitSec}秒お待ちください。`
      };
    }

    // 同一本文の多重書き込み防止（5分以内）
    if (
      type === "post" &&
      bodyHash &&
      row.meta === bodyHash &&
      elapsedMs < 5 * 60 * 1000
    ) {
      return {
        allowed: false,
        error: "ERROR: 多重書き込み（同一内容の連続投稿）は禁止されています。"
      };
    }
  }

  await db
    .prepare(
      `INSERT INTO rate_limits (key, last_at, count, meta)
       VALUES (?, ?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         last_at = excluded.last_at,
         count = rate_limits.count + 1,
         meta = excluded.meta`
    )
    .bind(key, now, bodyHash || "")
    .run();

  return { allowed: true };
}
