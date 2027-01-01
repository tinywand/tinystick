import { getJstParts, getSettingsMap, sha256Hex } from "./utils.js";

const ERROR_BOARD_SLUG = "errorlog";
const DEDUPE_WINDOW_MS = 60 * 1000;
const LOG_IP_WINDOW_MS = 60 * 1000;
const LOG_IP_MAX_PER_WINDOW = 10;

function truncate(str, maxLen) {
  const s = String(str ?? "").trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen)}…(省略)`;
}

function formatLogBody(payload) {
  const lines = [];
  lines.push(`[発生元] ${truncate(payload.source || "unknown", 64)}`);
  lines.push(`[種別] ${truncate(payload.level || "error", 32)}`);
  if (payload.url) {
    lines.push(`[URL] ${truncate(payload.url, 300)}`);
  }
  lines.push(`[内容] ${truncate(payload.message || "(メッセージなし)", 1000)}`);
  if (payload.stack) {
    const stackLines = String(payload.stack)
      .replace(/\r\n/g, "\n")
      .split("\n")
      .slice(0, 12)
      .join("\n");
    lines.push("[詳細 / Stack]");
    lines.push(truncate(stackLines, 1600));
  }
  if (payload.userAgent) {
    lines.push(`[UA] ${truncate(payload.userAgent, 200)}`);
  }
  return lines.join("\n");
}

async function ensureLogBoardExists(db, now) {
  const board = await db
    .prepare("SELECT slug FROM boards WHERE slug = ? LIMIT 1")
    .bind(ERROR_BOARD_SLUG)
    .first();
  if (board) return true;

  await db
    .prepare(
      `INSERT OR IGNORE INTO boards
        (slug, category, title, subtitle, default_name, local_rule, sort_order, is_system_log, is_archived, created_at)
       VALUES (?, '運営・開発', 'ログ', 'システムエラー自動記録板（調査メモの返信可）', '名無しさん',
               '・エラー発生時にシステムが日別スレッドへ自動記録します。', 60, 1, 0, ?)`
    )
    .bind(ERROR_BOARD_SLUG, now)
    .run();
  return true;
}

async function findOrCreateDailyLogThread(db, jst, now) {
  const existing = await db
    .prepare(
      `SELECT id, res_count, is_locked, log_part
       FROM threads
       WHERE board_slug = ? AND log_date = ? AND is_deleted = 0 AND is_archived = 0
       ORDER BY log_part DESC
       LIMIT 1`
    )
    .bind(ERROR_BOARD_SLUG, jst.isoDate)
    .first();

  if (existing && Number(existing.is_locked) === 0 && Number(existing.res_count) < 1000) {
    return existing.id;
  }

  const nextPart = existing ? Number(existing.log_part) + 1 : 1;
  const title =
    nextPart === 1
      ? `【${jst.slashDate}】システムエラーログ`
      : `【${jst.slashDate}】システムエラーログ Part${nextPart}`;

  const inserted = await db
    .prepare(
      `INSERT INTO threads
        (board_slug, title, res_count, is_locked, is_archived, is_deleted, log_date, log_part, created_at, bumped_at, last_posted_at)
       VALUES (?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?)`
    )
    .bind(ERROR_BOARD_SLUG, title, jst.isoDate, nextPart, now, now, now)
    .run();

  return inserted.meta.last_row_id;
}

/**
 * エラーログを「ログ」板の日別スレッドへ自動追記する
 */
export async function appendErrorLog(db, env, payload, { ipHash = "", skipRateLimit = false } = {}) {
  const now = Date.now();
  const jst = getJstParts(now);

  // 1. 同一エラーの短時間重複抑止（無限ループ・連投防止）
  const signature = await sha256Hex(
    `${payload.source || ""}:${payload.level || ""}:${String(payload.message || "").slice(0, 200)}`
  );
  const dedupeKey = `log_dedupe:${signature.slice(0, 24)}`;
  const prevDedupe = await db
    .prepare("SELECT last_at FROM rate_limits WHERE key = ? LIMIT 1")
    .bind(dedupeKey)
    .first();

  if (prevDedupe && now - Number(prevDedupe.last_at) < DEDUPE_WINDOW_MS) {
    return { recorded: false, reason: "deduplicated" };
  }

  // 2. IP単位のログ送信レート制限
  if (!skipRateLimit && ipHash) {
    const ipKey = `log_ip:${ipHash}`;
    const prevIp = await db
      .prepare("SELECT last_at, count FROM rate_limits WHERE key = ? LIMIT 1")
      .bind(ipKey)
      .first();

    if (prevIp && now - Number(prevIp.last_at) < LOG_IP_WINDOW_MS) {
      if (Number(prevIp.count) >= LOG_IP_MAX_PER_WINDOW) {
        return { recorded: false, reason: "rate_limited" };
      }
      await db
        .prepare("UPDATE rate_limits SET count = count + 1 WHERE key = ?")
        .bind(ipKey)
        .run();
    } else {
      await db
        .prepare(
          `INSERT INTO rate_limits (key, last_at, count, meta)
           VALUES (?, ?, 1, '')
           ON CONFLICT(key) DO UPDATE SET last_at = excluded.last_at, count = 1`
        )
        .bind(ipKey, now)
        .run();
    }
  }

  await db
    .prepare(
      `INSERT INTO rate_limits (key, last_at, count, meta)
       VALUES (?, ?, 1, '')
       ON CONFLICT(key) DO UPDATE SET last_at = excluded.last_at, count = rate_limits.count + 1`
    )
    .bind(dedupeKey, now)
    .run();

  await ensureLogBoardExists(db, now);

  const body = formatLogBody(payload);
  const bodyHash = await sha256Hex(body);
  const maxRes = Number(env.MAX_RES_PER_THREAD || 1000);

  for (let attempt = 0; attempt < 3; attempt++) {
    const threadId = await findOrCreateDailyLogThread(db, jst, now);
    const thread = await db
      .prepare("SELECT res_count, is_locked FROM threads WHERE id = ?")
      .bind(threadId)
      .first();
    if (!thread || Number(thread.is_locked) === 1 || Number(thread.res_count) >= maxRes) {
      continue;
    }

    const nextResNo = Number(thread.res_count) + 1;
    const isSage = nextResNo > 1; // 1レス目以外はsageで記録
    const shouldLock = nextResNo >= maxRes ? 1 : 0;

    try {
      const results = await db.batch([
        db
          .prepare(
            `UPDATE threads
             SET res_count = res_count + 1,
                 last_posted_at = ?,
                 bumped_at = CASE WHEN ? = 1 THEN bumped_at ELSE ? END,
                 is_locked = CASE WHEN ? = 1 THEN 1 ELSE is_locked END
             WHERE id = ? AND res_count = ? AND is_locked = 0`
          )
          .bind(now, isSage ? 1 : 0, now, shouldLock, threadId, thread.res_count),
        db
          .prepare(
            `INSERT INTO posts
              (thread_id, board_slug, res_no, name, trip, cap_label, cap_color, mail, body, posted_at, date_str, daily_id, ip_hash, body_hash, delete_mode, is_system)
             VALUES (?, ?, ?, 'システム', '', '自動ログ ★', '#0055AA', ?, ?, ?, ?, 'SYSTEM', ?, ?, 0, 1)`
          )
          .bind(
            threadId,
            ERROR_BOARD_SLUG,
            nextResNo,
            isSage ? "sage" : "",
            body,
            now,
            jst.dateStr,
            ipHash || "system",
            bodyHash
          )
      ]);

      if (results[0].meta.changes === 0) {
        continue;
      }

      if (shouldLock === 1) {
        const settings = await getSettingsMap(db);
        await db
          .prepare(
            `INSERT OR IGNORE INTO posts
              (thread_id, board_slug, res_no, name, trip, cap_label, cap_color, mail, body, posted_at, date_str, daily_id, ip_hash, body_hash, delete_mode, is_system)
             VALUES (?, ?, ?, ?, '', '', '', '', ?, ?, 'Over 1000 Thread', '', '', '', 0, 1)`
          )
          .bind(
            threadId,
            ERROR_BOARD_SLUG,
            maxRes + 1,
            settings.over1000_name || "１００１",
            settings.over1000_body ||
              "このスレッドは１０００を超えました。\nもう書けないので、新しいスレッドを立ててくださいです。。。",
            now
          )
          .run();
      }

      return { recorded: true, threadId, resNo: nextResNo };
    } catch {
      // 競合時はリトライ
    }
  }

  return { recorded: false, reason: "conflict" };
}
