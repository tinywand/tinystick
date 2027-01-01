import { handleAdminRequest } from "./admin.js";
import { appendErrorLog } from "./logger.js";
import {
  checkAndTouchRateLimit,
  checkIpBanned,
  checkNgWords,
  resolveNameIdentity,
  validatePostInput
} from "./moderation.js";
import {
  corsHeaders,
  errorResponse,
  generateDailyId,
  getClientIp,
  getJstParts,
  getSettingsMap,
  hashIp,
  isOriginAllowed,
  jsonResponse,
  readJsonBody,
  sha256Hex
} from "./utils.js";

function formatPublicPost(row) {
  if (Number(row.delete_mode) === 2) {
    // 透明あぼーん（レス番号ごと非表示）
    return null;
  }
  if (Number(row.delete_mode) === 1) {
    // 通常あぼーん
    return {
      id: row.id,
      res_no: row.res_no,
      name: "あぼーん",
      trip: "",
      cap_label: "",
      cap_color: "",
      mail: "",
      body: "あぼーん",
      date_str: "あぼーん",
      daily_id: "",
      delete_mode: 1,
      is_system: 0
    };
  }
  return {
    id: row.id,
    res_no: row.res_no,
    name: row.name,
    trip: row.trip || "",
    cap_label: row.cap_label || "",
    cap_color: row.cap_color || "",
    mail: row.mail || "",
    body: row.body,
    date_str: row.date_str,
    daily_id: row.daily_id || "",
    delete_mode: 0,
    is_system: Number(row.is_system) || 0
  };
}

function calcMomentum(resCount, createdAt, now) {
  const days = Math.max((now - Number(createdAt)) / (24 * 60 * 60 * 1000), 1 / 24);
  return Math.round((Number(resCount) / days) * 10) / 10;
}

async function handleGetBoards(request, env) {
  const db = env.DB;
  const [boardsRes, settings] = await Promise.all([
    db
      .prepare(
        `SELECT b.slug, b.category, b.title, b.subtitle, b.default_name, b.local_rule,
                b.sort_order, b.is_system_log,
                (SELECT COUNT(*) FROM threads t
                 WHERE t.board_slug = b.slug AND t.is_deleted = 0 AND t.is_archived = 0) AS active_threads
         FROM boards b
         WHERE b.is_archived = 0
         ORDER BY b.sort_order ASC, b.slug ASC`
      )
      .all(),
    getSettingsMap(db)
  ]);

  return jsonResponse(
    {
      ok: true,
      site_title: settings.site_title || "tinywand BBS",
      boards: boardsRes.results || []
    },
    200,
    request,
    env
  );
}

async function handleGetBoardDetail(request, env, slug, url) {
  const db = env.DB;
  const board = await db
    .prepare(
      `SELECT slug, category, title, subtitle, default_name, local_rule, is_system_log
       FROM boards
       WHERE slug = ? AND is_archived = 0
       LIMIT 1`
    )
    .bind(slug)
    .first();

  if (!board) {
    return errorResponse("指定された板が見つかりません。", 404, request, env);
  }

  const mode = url.searchParams.get("mode") || "top";
  const showArchived = url.searchParams.get("archived") === "1" ? 1 : 0;
  const query = (url.searchParams.get("q") || "").trim();

  let threadsStmt;
  if (query) {
    threadsStmt = db
      .prepare(
        `SELECT id, board_slug, title, res_count, is_locked, is_archived, created_at, bumped_at, last_posted_at
         FROM threads
         WHERE board_slug = ? AND is_deleted = 0 AND is_archived = ? AND title LIKE ?
         ORDER BY bumped_at DESC
         LIMIT 200`
      )
      .bind(slug, showArchived, `%${query}%`);
  } else {
    threadsStmt = db
      .prepare(
        `SELECT id, board_slug, title, res_count, is_locked, is_archived, created_at, bumped_at, last_posted_at
         FROM threads
         WHERE board_slug = ? AND is_deleted = 0 AND is_archived = ?
         ORDER BY bumped_at DESC
         LIMIT 200`
      )
      .bind(slug, showArchived);
  }

  const { results: rawThreads } = await threadsStmt.all();
  const now = Date.now();
  const threads = (rawThreads || []).map((t) => ({
    ...t,
    momentum: calcMomentum(t.res_count, t.created_at, now)
  }));

  // 板トップ表示（旧2ch風: 上位10スレの1レス目＋最新10レスプレビュー付き）
  let previews = [];
  if (mode === "top" && !showArchived && threads.length > 0) {
    const topThreads = threads.slice(0, 10);
    const previewPromises = topThreads.map(async (t) => {
      const { results: postRows } = await db
        .prepare(
          `SELECT * FROM (
             SELECT id, res_no, name, trip, cap_label, cap_color, mail, body, date_str, daily_id, delete_mode, is_system
             FROM posts
             WHERE thread_id = ? AND res_no = 1
             UNION ALL
             SELECT * FROM (
               SELECT id, res_no, name, trip, cap_label, cap_color, mail, body, date_str, daily_id, delete_mode, is_system
               FROM posts
               WHERE thread_id = ? AND res_no > 1
               ORDER BY res_no DESC
               LIMIT 10
             )
           )
           ORDER BY res_no ASC`
        )
        .bind(t.id, t.id)
        .all();

      const formatted = (postRows || []).map(formatPublicPost).filter(Boolean);
      const omitted = Math.max(0, Number(t.res_count) - formatted.length);
      return {
        thread: t,
        omitted_count: omitted,
        posts: formatted
      };
    });
    previews = await Promise.all(previewPromises);
  }

  return jsonResponse(
    {
      ok: true,
      board,
      mode,
      archived: showArchived === 1,
      threads,
      previews
    },
    200,
    request,
    env
  );
}

async function handleGetThread(request, env, threadId, url) {
  const db = env.DB;
  const thread = await db
    .prepare(
      `SELECT t.id, t.board_slug, t.title, t.res_count, t.is_locked, t.is_archived,
              t.created_at, t.bumped_at, t.last_posted_at,
              b.title AS board_title, b.default_name AS board_default_name, b.is_system_log
       FROM threads t
       JOIN boards b ON b.slug = t.board_slug
       WHERE t.id = ? AND t.is_deleted = 0
       LIMIT 1`
    )
    .bind(threadId)
    .first();

  if (!thread) {
    return errorResponse("指定されたスレッドが見つかりません。", 404, request, env);
  }

  const after = url.searchParams.get("after");
  const range = url.searchParams.get("range") || "all";

  let rows = [];
  if (after !== null && /^\d+$/.test(after)) {
    const afterNo = Number(after);
    const res = await db
      .prepare(
        `SELECT id, res_no, name, trip, cap_label, cap_color, mail, body, date_str, daily_id, delete_mode, is_system
         FROM posts
         WHERE thread_id = ? AND res_no > ?
         ORDER BY res_no ASC`
      )
      .bind(threadId, afterNo)
      .all();
    rows = res.results || [];
  } else if (range === "l50") {
    const res = await db
      .prepare(
        `SELECT * FROM (
           SELECT id, res_no, name, trip, cap_label, cap_color, mail, body, date_str, daily_id, delete_mode, is_system
           FROM posts
           WHERE thread_id = ? AND res_no = 1
           UNION ALL
           SELECT * FROM (
             SELECT id, res_no, name, trip, cap_label, cap_color, mail, body, date_str, daily_id, delete_mode, is_system
             FROM posts
             WHERE thread_id = ? AND res_no > 1
             ORDER BY res_no DESC
             LIMIT 50
           )
         )
         ORDER BY res_no ASC`
      )
      .bind(threadId, threadId)
      .all();
    rows = res.results || [];
  } else if (range === "1-100") {
    const res = await db
      .prepare(
        `SELECT id, res_no, name, trip, cap_label, cap_color, mail, body, date_str, daily_id, delete_mode, is_system
         FROM posts
         WHERE thread_id = ? AND res_no <= 100
         ORDER BY res_no ASC`
      )
      .bind(threadId)
      .all();
    rows = res.results || [];
  } else {
    const res = await db
      .prepare(
        `SELECT id, res_no, name, trip, cap_label, cap_color, mail, body, date_str, daily_id, delete_mode, is_system
         FROM posts
         WHERE thread_id = ?
         ORDER BY res_no ASC`
      )
      .bind(threadId)
      .all();
    rows = res.results || [];
  }

  const posts = rows.map(formatPublicPost).filter(Boolean);

  return jsonResponse(
    {
      ok: true,
      thread,
      range,
      posts
    },
    200,
    request,
    env
  );
}

async function handleCreateThread(request, env, slug) {
  const db = env.DB;
  const board = await db
    .prepare(
      "SELECT slug, default_name, is_archived FROM boards WHERE slug = ? LIMIT 1"
    )
    .bind(slug)
    .first();

  if (!board || Number(board.is_archived) === 1) {
    return errorResponse("指定された板が見つかりません。", 404, request, env);
  }

  const body = await readJsonBody(request);
  const validated = validatePostInput({
    title: body.title,
    name: body.name,
    mail: body.mail,
    body: body.body,
    requireTitle: true
  });
  if (!validated.ok) {
    return errorResponse(validated.error, 400, request, env, "VALIDATION_ERROR");
  }

  const ip = getClientIp(request);
  const ipHash = await hashIp(ip, env);
  const now = Date.now();

  const ban = await checkIpBanned(db, ipHash, now);
  if (ban.banned) {
    return errorResponse(
      `ERROR: ${ban.reason}`,
      403,
      request,
      env,
      "IP_BANNED"
    );
  }

  const ng = await checkNgWords(db, [
    validated.title,
    validated.name,
    validated.mail,
    validated.body
  ]);
  if (ng.blocked) {
    return errorResponse(ng.error, 400, request, env, "NG_WORD");
  }

  const settings = await getSettingsMap(db);
  const cooldownSec = Number(
    settings.thread_cooldown_sec ?? env.THREAD_COOLDOWN_SEC ?? 180
  );
  const identity = await resolveNameIdentity(
    validated.name,
    board.default_name,
    db,
    env
  );
  const isCap = Boolean(identity.capLabel);

  if (!isCap) {
    const rate = await checkAndTouchRateLimit(db, {
      type: "thread",
      ipHash,
      bodyHash: "",
      cooldownSec,
      now
    });
    if (!rate.allowed) {
      return errorResponse(rate.error, 429, request, env, "RATE_LIMITED");
    }
  }

  const jst = getJstParts(now);
  const dailyId = identity.hideId
    ? "???"
    : await generateDailyId(ip, slug, jst.isoDate, env);
  const bodyHash = await sha256Hex(validated.body);

  const threadInsert = await db
    .prepare(
      `INSERT INTO threads
        (board_slug, title, res_count, is_locked, is_archived, is_deleted, created_at, bumped_at, last_posted_at)
       VALUES (?, ?, 1, 0, 0, 0, ?, ?, ?)`
    )
    .bind(slug, validated.title, now, now, now)
    .run();

  const threadId = threadInsert.meta.last_row_id;

  await db
    .prepare(
      `INSERT INTO posts
        (thread_id, board_slug, res_no, name, trip, cap_label, cap_color, mail, body, posted_at, date_str, daily_id, ip_hash, body_hash, delete_mode, is_system)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`
    )
    .bind(
      threadId,
      slug,
      identity.name,
      identity.trip,
      identity.capLabel,
      identity.capColor,
      validated.mail,
      validated.body,
      now,
      jst.dateStr,
      dailyId,
      ipHash,
      bodyHash
    )
    .run();

  return jsonResponse(
    {
      ok: true,
      thread_id: threadId,
      board_slug: slug,
      res_no: 1
    },
    201,
    request,
    env
  );
}

async function handleCreatePost(request, env, threadId) {
  const db = env.DB;
  const threadMeta = await db
    .prepare(
      `SELECT t.id, t.board_slug, t.res_count, t.is_locked, t.is_archived, t.is_deleted,
              b.default_name AS board_default_name
       FROM threads t
       JOIN boards b ON b.slug = t.board_slug
       WHERE t.id = ?
       LIMIT 1`
    )
    .bind(threadId)
    .first();

  if (!threadMeta || Number(threadMeta.is_deleted) === 1) {
    return errorResponse("指定されたスレッドが見つかりません。", 404, request, env);
  }
  if (Number(threadMeta.is_archived) === 1) {
    return errorResponse(
      "ERROR: このスレッドはdat落ち（過去ログ）のため書き込めません。",
      403,
      request,
      env,
      "THREAD_ARCHIVED"
    );
  }

  const maxRes = Number(env.MAX_RES_PER_THREAD || 1000);
  if (Number(threadMeta.is_locked) === 1 || Number(threadMeta.res_count) >= maxRes) {
    return errorResponse(
      `ERROR: このスレッドは${maxRes}を超えているため書き込めません。新しいスレッドを立ててください。`,
      403,
      request,
      env,
      "THREAD_FULL"
    );
  }

  const body = await readJsonBody(request);
  const validated = validatePostInput({
    name: body.name,
    mail: body.mail,
    body: body.body,
    requireTitle: false
  });
  if (!validated.ok) {
    return errorResponse(validated.error, 400, request, env, "VALIDATION_ERROR");
  }

  const ip = getClientIp(request);
  const ipHash = await hashIp(ip, env);
  const now = Date.now();

  const ban = await checkIpBanned(db, ipHash, now);
  if (ban.banned) {
    return errorResponse(`ERROR: ${ban.reason}`, 403, request, env, "IP_BANNED");
  }

  const ng = await checkNgWords(db, [
    validated.name,
    validated.mail,
    validated.body
  ]);
  if (ng.blocked) {
    return errorResponse(ng.error, 400, request, env, "NG_WORD");
  }

  const settings = await getSettingsMap(db);
  const cooldownSec = Number(
    settings.post_cooldown_sec ?? env.POST_COOLDOWN_SEC ?? 10
  );
  const identity = await resolveNameIdentity(
    validated.name,
    threadMeta.board_default_name,
    db,
    env
  );
  const isCap = Boolean(identity.capLabel);
  const bodyHash = await sha256Hex(validated.body);

  if (!isCap) {
    const rate = await checkAndTouchRateLimit(db, {
      type: "post",
      ipHash,
      bodyHash,
      cooldownSec,
      now
    });
    if (!rate.allowed) {
      return errorResponse(rate.error, 429, request, env, "RATE_LIMITED");
    }
  }

  const jst = getJstParts(now);
  const dailyId = identity.hideId
    ? "???"
    : await generateDailyId(ip, threadMeta.board_slug, jst.isoDate, env);
  const isSage = validated.mail.toLowerCase().includes("sage");

  // 1..1000 連番の排他制御付き書き込み（同時投稿競合時は最大3回リトライ）
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await db
      .prepare(
        "SELECT res_count, is_locked, is_archived, is_deleted FROM threads WHERE id = ?"
      )
      .bind(threadId)
      .first();

    if (
      !current ||
      Number(current.is_deleted) === 1 ||
      Number(current.is_archived) === 1 ||
      Number(current.is_locked) === 1 ||
      Number(current.res_count) >= maxRes
    ) {
      return errorResponse(
        `ERROR: このスレッドは${maxRes}を超えているため書き込めません。`,
        403,
        request,
        env,
        "THREAD_FULL"
      );
    }

    const nextResNo = Number(current.res_count) + 1;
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
             WHERE id = ? AND res_count = ? AND is_locked = 0 AND is_archived = 0 AND is_deleted = 0`
          )
          .bind(
            now,
            isSage ? 1 : 0,
            now,
            shouldLock,
            threadId,
            current.res_count
          ),
        db
          .prepare(
            `INSERT INTO posts
              (thread_id, board_slug, res_no, name, trip, cap_label, cap_color, mail, body, posted_at, date_str, daily_id, ip_hash, body_hash, delete_mode, is_system)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`
          )
          .bind(
            threadId,
            threadMeta.board_slug,
            nextResNo,
            identity.name,
            identity.trip,
            identity.capLabel,
            identity.capColor,
            validated.mail,
            validated.body,
            now,
            jst.dateStr,
            dailyId,
            ipHash,
            bodyHash
          )
      ]);

      if (results[0].meta.changes === 0) {
        continue;
      }

      if (shouldLock === 1) {
        await db
          .prepare(
            `INSERT OR IGNORE INTO posts
              (thread_id, board_slug, res_no, name, trip, cap_label, cap_color, mail, body, posted_at, date_str, daily_id, ip_hash, body_hash, delete_mode, is_system)
             VALUES (?, ?, ?, ?, '', '', '', '', ?, ?, 'Over 1000 Thread', '', '', '', 0, 1)`
          )
          .bind(
            threadId,
            threadMeta.board_slug,
            maxRes + 1,
            settings.over1000_name || "１００１",
            settings.over1000_body ||
              "このスレッドは１０００を超えました。\nもう書けないので、新しいスレッドを立ててくださいです。。。",
            now
          )
          .run();
      }

      return jsonResponse(
        {
          ok: true,
          thread_id: threadId,
          res_no: nextResNo,
          sage: isSage,
          locked: shouldLock === 1
        },
        201,
        request,
        env
      );
    } catch {
      // UNIQUE(thread_id, res_no) 競合時はリトライ
    }
  }

  return errorResponse(
    "ERROR: 書き込みが混雑しています。もう一度送信してください。",
    409,
    request,
    env,
    "WRITE_CONFLICT"
  );
}

async function handleCreateLog(request, env) {
  if (!isOriginAllowed(request, env)) {
    return errorResponse("許可されていないオリジンです。", 403, request, env);
  }
  if (env.LOG_API_KEY) {
    const sentKey = request.headers.get("X-Log-Key") || "";
    if (sentKey !== env.LOG_API_KEY) {
      return errorResponse("ログAPIキーが無効です。", 403, request, env);
    }
  }

  const body = await readJsonBody(request, 16384);
  if (!body || !body.message) {
    return errorResponse("message は必須です。", 400, request, env);
  }

  const ip = getClientIp(request);
  const ipHash = await hashIp(ip, env);
  const result = await appendErrorLog(
    env.DB,
    env,
    {
      source: body.source || "site",
      level: body.level || "error",
      message: body.message,
      stack: body.stack || "",
      url: body.url || request.headers.get("Referer") || "",
      userAgent: body.userAgent || request.headers.get("User-Agent") || ""
    },
    { ipHash }
  );

  return jsonResponse({ ok: true, ...result }, 200, request, env);
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(request, env)
      });
    }

    if (request.method !== "GET" && !isOriginAllowed(request, env)) {
      return errorResponse("許可されていないオリジンからのリクエストです。", 403, request, env, "ORIGIN_FORBIDDEN");
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    try {
      if (path === "/api/health" && request.method === "GET") {
        return jsonResponse(
          { ok: true, service: "tinywand-bbs", time: getJstParts().dateStr },
          200,
          request,
          env
        );
      }

      if (!env.DB) {
        return errorResponse(
          "D1 データベース（DB）がバインドされていません。Cloudflare 設定を確認してください。",
          503,
          request,
          env,
          "DB_NOT_BOUND"
        );
      }

      if (path.startsWith("/api/admin/")) {
        return await handleAdminRequest(request, env, path);
      }

      if (path === "/api/boards" && request.method === "GET") {
        return await handleGetBoards(request, env);
      }

      const boardMatch = path.match(/^\/api\/boards\/([a-z0-9_-]+)$/);
      if (boardMatch && request.method === "GET") {
        return await handleGetBoardDetail(request, env, boardMatch[1], url);
      }

      const createThreadMatch = path.match(
        /^\/api\/boards\/([a-z0-9_-]+)\/threads$/
      );
      if (createThreadMatch && request.method === "POST") {
        return await handleCreateThread(request, env, createThreadMatch[1]);
      }

      const threadMatch = path.match(/^\/api\/threads\/(\d+)$/);
      if (threadMatch && request.method === "GET") {
        return await handleGetThread(request, env, Number(threadMatch[1]), url);
      }

      const createPostMatch = path.match(/^\/api\/threads\/(\d+)\/posts$/);
      if (createPostMatch && request.method === "POST") {
        return await handleCreatePost(request, env, Number(createPostMatch[1]));
      }

      if (path === "/api/logs" && request.method === "POST") {
        return await handleCreateLog(request, env);
      }

      return errorResponse("APIエンドポイントが見つかりません。", 404, request, env);
    } catch (err) {
      const status = Number(err && err.status) || 500;
      if (status >= 500 && env.DB && path !== "/api/logs") {
        const logPromise = appendErrorLog(
          env.DB,
          env,
          {
            source: "bbs-worker",
            level: "fatal",
            message: `${request.method} ${path}: ${err?.message || String(err)}`,
            stack: err?.stack || "",
            url: request.url
          },
          { skipRateLimit: true }
        ).catch(() => {});
        if (ctx && typeof ctx.waitUntil === "function") {
          ctx.waitUntil(logPromise);
        } else {
          await logPromise;
        }
      }
      return errorResponse(
        status >= 500
          ? "サーバー内部でエラーが発生しました。"
          : err?.message || "リクエストの処理に失敗しました。",
        status,
        request,
        env,
        status >= 500 ? "INTERNAL_ERROR" : "BAD_REQUEST"
      );
    }
  }
};
