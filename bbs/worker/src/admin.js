import {
  createAdminToken,
  errorResponse,
  getSecret,
  getSettingsMap,
  jsonResponse,
  readJsonBody,
  sha256Hex,
  timingSafeEqual,
  verifyAdminToken
} from "./utils.js";

export async function handleAdminRequest(request, env, path) {
  const method = request.method;
  const db = env.DB;

  if (path === "/api/admin/login" && method === "POST") {
    if (!env.ADMIN_PASSWORD) {
      return errorResponse(
        "管理パスワード（ADMIN_PASSWORD）が Cloudflare Workers のシークレットに設定されていません。",
        503,
        request,
        env,
        "ADMIN_NOT_CONFIGURED"
      );
    }
    const body = await readJsonBody(request);
    const password = String(body.password || "");
    if (!timingSafeEqual(password, env.ADMIN_PASSWORD)) {
      return errorResponse(
        "パスワードが正しくありません。",
        401,
        request,
        env,
        "INVALID_PASSWORD"
      );
    }
    const token = await createAdminToken(env);
    return jsonResponse({ ok: true, token }, 200, request, env);
  }

  const authed = await verifyAdminToken(request, env);
  if (!authed) {
    return errorResponse("管理者認証が必要です。", 401, request, env, "UNAUTHORIZED");
  }

  // GET /api/admin/overview
  if (path === "/api/admin/overview" && method === "GET") {
    const [boardsRes, threadsRes, ngRes, bansRes, capsRes, settings] =
      await Promise.all([
        db
          .prepare(
            `SELECT b.*,
                    (SELECT COUNT(*) FROM threads t WHERE t.board_slug = b.slug AND t.is_deleted = 0) AS thread_count
             FROM boards b
             ORDER BY b.sort_order ASC, b.slug ASC`
          )
          .all(),
        db
          .prepare(
            `SELECT t.*, b.title AS board_title
             FROM threads t
             LEFT JOIN boards b ON b.slug = t.board_slug
             ORDER BY t.last_posted_at DESC
             LIMIT 100`
          )
          .all(),
        db.prepare("SELECT * FROM ng_words ORDER BY id DESC").all(),
        db.prepare("SELECT * FROM banned_ips ORDER BY created_at DESC").all(),
        db
          .prepare(
            "SELECT id, display_name, color, hide_id, created_at FROM caps ORDER BY id DESC"
          )
          .all(),
        getSettingsMap(db)
      ]);

    return jsonResponse(
      {
        ok: true,
        boards: boardsRes.results || [],
        threads: threadsRes.results || [],
        ng_words: ngRes.results || [],
        banned_ips: bansRes.results || [],
        caps: capsRes.results || [],
        settings
      },
      200,
      request,
      env
    );
  }

  // POST /api/admin/boards (create or update)
  if (path === "/api/admin/boards" && method === "POST") {
    const body = await readJsonBody(request);
    const slug = String(body.slug || "").trim().toLowerCase();
    const category = String(body.category || "").trim();
    const title = String(body.title || "").trim();
    const subtitle = String(body.subtitle || "").trim();
    const defaultName = String(body.default_name || "風吹けば名無し").trim();
    const localRule = String(body.local_rule || "").trim();
    const sortOrder = Number.isFinite(Number(body.sort_order))
      ? Math.trunc(Number(body.sort_order))
      : 100;
    const isArchived = body.is_archived ? 1 : 0;

    if (!/^[a-z0-9_-]{2,32}$/.test(slug)) {
      return errorResponse(
        "板スラッグは半角英小文字・数字・ハイフン・アンダースコア（2〜32文字）で指定してください。",
        400,
        request,
        env
      );
    }
    if (!category || !title) {
      return errorResponse("カテゴリと板名は必須です。", 400, request, env);
    }

    const now = Date.now();
    await db
      .prepare(
        `INSERT INTO boards
          (slug, category, title, subtitle, default_name, local_rule, sort_order, is_system_log, is_archived, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET
           category = excluded.category,
           title = excluded.title,
           subtitle = excluded.subtitle,
           default_name = excluded.default_name,
           local_rule = excluded.local_rule,
           sort_order = excluded.sort_order,
           is_archived = excluded.is_archived`
      )
      .bind(
        slug,
        category,
        title,
        subtitle,
        defaultName || "風吹けば名無し",
        localRule,
        sortOrder,
        isArchived,
        now
      )
      .run();

    return jsonResponse({ ok: true, slug }, 200, request, env);
  }

  // DELETE /api/admin/boards/:slug (アーカイブ切替)
  const boardMatch = path.match(/^\/api\/admin\/boards\/([a-z0-9_-]+)$/);
  if (boardMatch && method === "DELETE") {
    const slug = boardMatch[1];
    if (slug === "errorlog") {
      return errorResponse("ログ板は無効化できません。", 400, request, env);
    }
    await db
      .prepare("UPDATE boards SET is_archived = 1 WHERE slug = ?")
      .bind(slug)
      .run();
    return jsonResponse({ ok: true }, 200, request, env);
  }

  // GET /api/admin/threads/:id/posts (管理人向けレス詳細: ip_hash・元本文含む)
  const threadPostsMatch = path.match(/^\/api\/admin\/threads\/(\d+)\/posts$/);
  if (threadPostsMatch && method === "GET") {
    const threadId = Number(threadPostsMatch[1]);
    const thread = await db
      .prepare("SELECT * FROM threads WHERE id = ? LIMIT 1")
      .bind(threadId)
      .first();
    if (!thread) {
      return errorResponse("スレッドが見つかりません。", 404, request, env);
    }
    const { results } = await db
      .prepare(
        `SELECT id, thread_id, res_no, name, trip, cap_label, cap_color, mail, body,
                posted_at, date_str, daily_id, ip_hash, delete_mode, is_system
         FROM posts
         WHERE thread_id = ?
         ORDER BY res_no ASC`
      )
      .bind(threadId)
      .all();
    return jsonResponse(
      { ok: true, thread, posts: results || [] },
      200,
      request,
      env
    );
  }

  // POST /api/admin/posts/:id/delete (あぼーん / 透明あぼーん / 復元)
  const postDelMatch = path.match(/^\/api\/admin\/posts\/(\d+)\/delete$/);
  if (postDelMatch && method === "POST") {
    const postId = Number(postDelMatch[1]);
    const body = await readJsonBody(request);
    const mode = Number(body.delete_mode);
    if (![0, 1, 2].includes(mode)) {
      return errorResponse(
        "delete_mode は 0（復元）, 1（あぼーん）, 2（透明あぼーん）のいずれかを指定してください。",
        400,
        request,
        env
      );
    }
    await db
      .prepare("UPDATE posts SET delete_mode = ? WHERE id = ?")
      .bind(mode, postId)
      .run();
    return jsonResponse({ ok: true, id: postId, delete_mode: mode }, 200, request, env);
  }

  // POST /api/admin/threads/:id/status (ロック / dat落ち / 削除)
  const threadStatusMatch = path.match(/^\/api\/admin\/threads\/(\d+)\/status$/);
  if (threadStatusMatch && method === "POST") {
    const threadId = Number(threadStatusMatch[1]);
    const body = await readJsonBody(request);
    const current = await db
      .prepare("SELECT is_locked, is_archived, is_deleted FROM threads WHERE id = ?")
      .bind(threadId)
      .first();
    if (!current) {
      return errorResponse("スレッドが見つかりません。", 404, request, env);
    }
    const isLocked =
      body.is_locked !== undefined ? (body.is_locked ? 1 : 0) : current.is_locked;
    const isArchived =
      body.is_archived !== undefined
        ? body.is_archived
          ? 1
          : 0
        : current.is_archived;
    const isDeleted =
      body.is_deleted !== undefined
        ? body.is_deleted
          ? 1
          : 0
        : current.is_deleted;

    await db
      .prepare(
        "UPDATE threads SET is_locked = ?, is_archived = ?, is_deleted = ? WHERE id = ?"
      )
      .bind(isLocked, isArchived, isDeleted, threadId)
      .run();
    return jsonResponse(
      { ok: true, id: threadId, is_locked: isLocked, is_archived: isArchived, is_deleted: isDeleted },
      200,
      request,
      env
    );
  }

  // POST /api/admin/ng-words
  if (path === "/api/admin/ng-words" && method === "POST") {
    const body = await readJsonBody(request);
    const word = String(body.word || "").trim();
    const isRegex = body.is_regex ? 1 : 0;
    const note = String(body.note || "").trim();
    if (!word) {
      return errorResponse("NGワードを入力してください。", 400, request, env);
    }
    if (isRegex) {
      try {
        new RegExp(word, "i");
      } catch {
        return errorResponse("正規表現の構文が正しくありません。", 400, request, env);
      }
    }
    await db
      .prepare(
        "INSERT OR REPLACE INTO ng_words (word, is_regex, note, created_at) VALUES (?, ?, ?, ?)"
      )
      .bind(word, isRegex, note, Date.now())
      .run();
    return jsonResponse({ ok: true }, 200, request, env);
  }

  // DELETE /api/admin/ng-words/:id
  const ngDelMatch = path.match(/^\/api\/admin\/ng-words\/(\d+)$/);
  if (ngDelMatch && method === "DELETE") {
    await db
      .prepare("DELETE FROM ng_words WHERE id = ?")
      .bind(Number(ngDelMatch[1]))
      .run();
    return jsonResponse({ ok: true }, 200, request, env);
  }

  // POST /api/admin/bans
  if (path === "/api/admin/bans" && method === "POST") {
    const body = await readJsonBody(request);
    const ipHash = String(body.ip_hash || "").trim();
    const reason = String(body.reason || "荒らし行為のため規制").trim();
    const hours =
      body.hours !== undefined && body.hours !== "" && Number(body.hours) > 0
        ? Number(body.hours)
        : null;
    if (!ipHash) {
      return errorResponse("ip_hash を指定してください。", 400, request, env);
    }
    const expiresAt = hours ? Date.now() + hours * 60 * 60 * 1000 : null;
    await db
      .prepare(
        `INSERT OR REPLACE INTO banned_ips (ip_hash, reason, expires_at, created_at)
         VALUES (?, ?, ?, ?)`
      )
      .bind(ipHash, reason, expiresAt, Date.now())
      .run();
    return jsonResponse({ ok: true }, 200, request, env);
  }

  // DELETE /api/admin/bans/:ipHash
  const banDelMatch = path.match(/^\/api\/admin\/bans\/([a-f0-9]+)$/);
  if (banDelMatch && method === "DELETE") {
    await db
      .prepare("DELETE FROM banned_ips WHERE ip_hash = ?")
      .bind(banDelMatch[1])
      .run();
    return jsonResponse({ ok: true }, 200, request, env);
  }

  // POST /api/admin/caps
  if (path === "/api/admin/caps" && method === "POST") {
    const body = await readJsonBody(request);
    const capKey = String(body.cap_key || "").trim();
    const displayName = String(body.display_name || "").trim();
    const color = String(body.color || "#B00020").trim();
    const hideId = body.hide_id ? 1 : 0;
    if (capKey.length < 4) {
      return errorResponse("キャップキーは4文字以上にしてください。", 400, request, env);
    }
    if (!displayName) {
      return errorResponse("表示名（例: 管理人 ★）を入力してください。", 400, request, env);
    }
    const safeColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#B00020";
    const keyHash = await sha256Hex(`cap:${getSecret(env)}:${capKey}`);
    await db
      .prepare(
        `INSERT OR REPLACE INTO caps (key_hash, display_name, color, hide_id, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(keyHash, displayName, safeColor, hideId, Date.now())
      .run();
    return jsonResponse({ ok: true }, 200, request, env);
  }

  // DELETE /api/admin/caps/:id
  const capDelMatch = path.match(/^\/api\/admin\/caps\/(\d+)$/);
  if (capDelMatch && method === "DELETE") {
    await db
      .prepare("DELETE FROM caps WHERE id = ?")
      .bind(Number(capDelMatch[1]))
      .run();
    return jsonResponse({ ok: true }, 200, request, env);
  }

  // PUT /api/admin/settings
  if (path === "/api/admin/settings" && method === "PUT") {
    const body = await readJsonBody(request);
    const allowedKeys = [
      "site_title",
      "post_cooldown_sec",
      "thread_cooldown_sec",
      "over1000_name",
      "over1000_body"
    ];
    const stmts = [];
    for (const key of allowedKeys) {
      if (body[key] !== undefined) {
        stmts.push(
          db
            .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
            .bind(key, String(body[key]))
        );
      }
    }
    if (stmts.length > 0) {
      await db.batch(stmts);
    }
    return jsonResponse({ ok: true }, 200, request, env);
  }

  return errorResponse("管理APIエンドポイントが見つかりません。", 404, request, env);
}
