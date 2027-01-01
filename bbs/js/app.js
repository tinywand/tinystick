(function () {
  "use strict";

  const { escapeHtml, buildThreadIndexes, renderPostHtml } = window.BBS_FORMAT;
  const API = window.BBS_API;

  const PREFS_KEY = "tinywand_bbs_prefs";

  const state = {
    siteTitle: "tinywand BBS",
    boards: [],
    currentView: null,
    currentBoardSlug: null,
    currentThread: null,
    currentPosts: [],
    currentIndexes: null,
    previewPostMaps: new Map(), // threadId -> Map<resNo, post>
    aaPreserve: false,
    prefs: loadPrefs()
  };

  const els = {
    bbsMenu: document.getElementById("bbsMenu"),
    main: document.getElementById("bbsMain"),
    mobileTitle: document.getElementById("mobileTitle"),
    mobileMenuBtn: document.getElementById("mobileMenuBtn"),
    drawerBackdrop: document.getElementById("drawerBackdrop"),
    popupLayer: document.getElementById("anchorPopupLayer")
  };

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          name: typeof parsed.name === "string" ? parsed.name : "",
          mail: typeof parsed.mail === "string" ? parsed.mail : "",
          aaPreserve: Boolean(parsed.aaPreserve)
        };
      }
    } catch {
      // ignore
    }
    return { name: "", mail: "", aaPreserve: false };
  }

  function savePrefs(partial) {
    state.prefs = { ...state.prefs, ...partial };
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs));
    } catch {
      // ignore
    }
  }

  state.aaPreserve = state.prefs.aaPreserve;
  document.body.classList.toggle("aa-preserve", state.aaPreserve);

  // =====================================================================
  // 自動エラーログ送信（BBS自身のフロントエラーを「ログ」板へ記録）
  // =====================================================================
  window.addEventListener("error", (event) => {
    if (!event) return;
    API.sendErrorLog({
      source: "bbs-frontend",
      level: "error",
      message: event.message || "Unhandled script error",
      stack:
        (event.error && event.error.stack) ||
        `${event.filename || ""}:${event.lineno || 0}:${event.colno || 0}`
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event && event.reason;
    const msg =
      reason && reason.message ? reason.message : String(reason || "Unhandled rejection");
    if (reason && reason.code === "API_NOT_CONFIGURED") return;
    API.sendErrorLog({
      source: "bbs-frontend",
      level: "unhandledrejection",
      message: msg,
      stack: reason && reason.stack ? reason.stack : ""
    });
  });

  // =====================================================================
  // モバイルメニュー制御
  // =====================================================================
  function closeMenu() {
    document.body.classList.remove("menu-open");
  }

  if (els.mobileMenuBtn) {
    els.mobileMenuBtn.addEventListener("click", () => {
      document.body.classList.toggle("menu-open");
    });
  }
  if (els.drawerBackdrop) {
    els.drawerBackdrop.addEventListener("click", closeMenu);
  }

  // =====================================================================
  // ポップアップ（アンカー / 逆参照 / 同一ID）
  // =====================================================================
  let popupHideTimer = null;

  function clearPopups() {
    if (els.popupLayer) els.popupLayer.innerHTML = "";
  }

  function showPopup(title, posts, anchorEl, threadId) {
    if (!els.popupLayer) return;
    clearTimeout(popupHideTimer);

    const htmlList =
      posts.length > 0
        ? posts
            .map((p) =>
              renderPostHtml(p, {
                threadId,
                indexes: state.currentIndexes,
                interactive: false
              })
            )
            .join("")
        : `<div class="res-item">該当するレスは現在の表示範囲にありません（「全部読む」で確認できます）。</div>`;

    const popup = document.createElement("div");
    popup.className = "anchor-popup";
    popup.innerHTML = `
      <div class="anchor-popup-header">
        <span>${escapeHtml(title)}</span>
        <button type="button" class="anchor-popup-close" aria-label="閉じる">×</button>
      </div>
      <div>${htmlList}</div>
    `;

    popup.querySelector(".anchor-popup-close").addEventListener("click", clearPopups);
    popup.addEventListener("mouseenter", () => clearTimeout(popupHideTimer));
    popup.addEventListener("mouseleave", () => {
      popupHideTimer = setTimeout(clearPopups, 220);
    });

    els.popupLayer.innerHTML = "";
    els.popupLayer.appendChild(popup);

    const rect = anchorEl.getBoundingClientRect();
    const popupRect = popup.getBoundingClientRect();
    let left = Math.min(
      Math.max(10, rect.left),
      Math.max(10, window.innerWidth - popupRect.width - 12)
    );
    let top = rect.bottom + 6;
    if (top + popupRect.height > window.innerHeight - 10) {
      top = Math.max(10, rect.top - popupRect.height - 6);
    }
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
  }

  function getPostMapForElement(el) {
    const tid = el.getAttribute("data-thread-id");
    if (tid && state.previewPostMaps.has(Number(tid))) {
      return state.previewPostMaps.get(Number(tid));
    }
    if (state.currentIndexes) {
      return state.currentIndexes.byResNo;
    }
    return new Map();
  }

  function resolveAnchorPosts(linkEl) {
    const start = Number(linkEl.getAttribute("data-res-start"));
    const endAttr = linkEl.getAttribute("data-res-end");
    const end = endAttr ? Math.min(Number(endAttr), start + 20) : start;
    const map = getPostMapForElement(linkEl);
    const list = [];
    for (let n = start; n <= end; n++) {
      if (map.has(n)) list.push(map.get(n));
    }
    const label = endAttr ? `>>${start}-${end}` : `>>${start}`;
    return { label, list, start };
  }

  document.addEventListener("mouseover", (event) => {
    const anchor = event.target.closest(".anchor-link");
    if (anchor) {
      const { label, list } = resolveAnchorPosts(anchor);
      showPopup(label, list, anchor, anchor.getAttribute("data-thread-id"));
      return;
    }
    const backrefBtn = event.target.closest(".backref-badge");
    if (backrefBtn && state.currentIndexes) {
      const resNo = Number(backrefBtn.getAttribute("data-backref-for"));
      const refNos = state.currentIndexes.backrefs.get(resNo) || [];
      const list = refNos
        .map((n) => state.currentIndexes.byResNo.get(n))
        .filter(Boolean);
      showPopup(`>>${resNo} への返信 (${list.length}件)`, list, backrefBtn);
    }
  });

  document.addEventListener("mouseout", (event) => {
    const trigger = event.target.closest(".anchor-link, .backref-badge");
    if (trigger) {
      popupHideTimer = setTimeout(clearPopups, 250);
    }
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".anchor-popup, .anchor-link, .backref-badge, .res-id")) {
      clearPopups();
    }

    // レス番号クリック → 入力欄に >>N を挿入
    const quoteLink = event.target.closest("[data-quote-res]");
    if (quoteLink) {
      event.preventDefault();
      const resNo = quoteLink.getAttribute("data-quote-res");
      const textarea = document.querySelector("#replyBody");
      if (textarea) {
        const prefix = textarea.value && !textarea.value.endsWith("\n") ? "\n" : "";
        textarea.value += `${prefix}>>${resNo}\n`;
        textarea.focus();
        textarea.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }

    // アンカークリック（スマホでタップ時はポップアップ、既に画面内にあればジャンプも可）
    const anchor = event.target.closest(".anchor-link");
    if (anchor) {
      event.preventDefault();
      const { label, list, start } = resolveAnchorPosts(anchor);
      if (window.innerWidth <= 768 || list.length > 1 || !document.getElementById(`res-${start}`)) {
        showPopup(label, list, anchor, anchor.getAttribute("data-thread-id"));
      } else {
        const target = document.getElementById(`res-${start}`);
        if (target) {
          clearPopups();
          document
            .querySelectorAll(".res-item.highlighted")
            .forEach((n) => n.classList.remove("highlighted"));
          target.classList.add("highlighted");
          target.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }
      return;
    }

    // 逆参照ボタン
    const backrefBtn = event.target.closest(".backref-badge");
    if (backrefBtn && state.currentIndexes) {
      event.preventDefault();
      const resNo = Number(backrefBtn.getAttribute("data-backref-for"));
      const refNos = state.currentIndexes.backrefs.get(resNo) || [];
      const list = refNos
        .map((n) => state.currentIndexes.byResNo.get(n))
        .filter(Boolean);
      showPopup(`>>${resNo} への返信 (${list.length}件)`, list, backrefBtn);
      return;
    }

    // IDクリック → 同じIDのレス抽出
    const idEl = event.target.closest(".res-id[data-daily-id]");
    if (idEl && state.currentIndexes) {
      event.preventDefault();
      const dailyId = idEl.getAttribute("data-daily-id");
      const resNos = state.currentIndexes.byDailyId.get(dailyId) || [];
      const list = resNos
        .map((n) => state.currentIndexes.byResNo.get(n))
        .filter(Boolean);
      showPopup(`ID:${dailyId} の書き込み (${list.length}件)`, list, idEl);
    }
  });

  // =====================================================================
  // BBSMENU（左フレーム）描画
  // =====================================================================
  function renderMenu() {
    if (!els.bbsMenu) return;

    const grouped = new Map();
    for (const b of state.boards) {
      if (!grouped.has(b.category)) grouped.set(b.category, []);
      grouped.get(b.category).push(b);
    }

    let catsHtml = "";
    for (const [cat, boards] of grouped.entries()) {
      const items = boards
        .map((b) => {
          const active = state.currentBoardSlug === b.slug ? ' class="active"' : "";
          const count = Number(b.active_threads || 0);
          return `<li><a href="#/board/${encodeURIComponent(b.slug)}"${active}>${escapeHtml(
            b.title
          )}</a><span class="bbsmenu-count">(${count})</span></li>`;
        })
        .join("");
      catsHtml += `<div class="bbsmenu-cat">${escapeHtml(cat)}</div><ul class="bbsmenu-list">${items}</ul>`;
    }

    els.bbsMenu.innerHTML = `
      <div class="bbsmenu-header">
        <a href="#/" class="bbsmenu-logo">★ ${escapeHtml(state.siteTitle)} ★</a>
      </div>
      ${catsHtml || `<p style="font-size:12px;">板一覧を読み込めませんでした。</p>`}
      <div class="bbsmenu-footer">
        <div><a href="#/">◆ 掲示板トップ</a></div>
        <div><a href="./admin.html">◆ 管理人パネル</a></div>
        <div><a href="../">◆ サイトトップへ戻る</a></div>
      </div>
    `;

    els.bbsMenu.querySelectorAll("a").forEach((a) => {
      a.addEventListener("click", closeMenu);
    });
  }

  // =====================================================================
  // 未設定・接続エラー画面
  // =====================================================================
  function renderApiSetupNotice(errorMsg) {
    const currentBase = API.getBase();
    els.main.innerHTML = `
      <div class="box-2ch">
        <h1 class="board-title">${escapeHtml(state.siteTitle)}</h1>
        <p class="board-subtitle">旧2ちゃんねる方式 匿名掲示板</p>
      </div>
      <div class="notice-info">
        <strong>バックエンド（Cloudflare Workers）の接続設定が必要です</strong><br>
        ${errorMsg ? `<div class="notice-error">${escapeHtml(errorMsg)}</div>` : ""}
        <p>Cloudflare Workers をデプロイ後、<code>bbs/js/config.js</code> の <code>API_BASE_URL</code> に Worker の URL を設定してください。</p>
        <p>今すぐ手元のブラウザだけで接続テストをする場合は、下の欄に Worker URL を入力して保存できます。</p>
        <form id="apiOverrideForm" class="form-row" style="margin-top:8px;">
          <input type="url" id="apiOverrideInput" class="input-2ch title-input"
                 placeholder="https://tinywand-bbs-worker.xxxx.workers.dev"
                 value="${escapeHtml(currentBase)}">
          <button type="submit" class="btn-submit-2ch">接続先を保存して再読み込み</button>
        </form>
      </div>
    `;
    const form = document.getElementById("apiOverrideForm");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const val = document.getElementById("apiOverrideInput").value;
      window.BBS_CONFIG.setApiBaseOverride(val);
      boot();
    });
  }

  // =====================================================================
  // 掲示板ポータルトップ（#/）
  // =====================================================================
  function renderPortal() {
    state.currentBoardSlug = null;
    state.currentThread = null;
    state.currentPosts = [];
    state.currentIndexes = null;
    renderMenu();
    if (els.mobileTitle) els.mobileTitle.textContent = state.siteTitle;
    document.title = state.siteTitle;

    const grouped = new Map();
    for (const b of state.boards) {
      if (!grouped.has(b.category)) grouped.set(b.category, []);
      grouped.get(b.category).push(b);
    }

    let sectionsHtml = "";
    for (const [cat, boards] of grouped.entries()) {
      const cards = boards
        .map(
          (b) => `
          <div class="portal-board-card">
            <h3><a href="#/board/${encodeURIComponent(b.slug)}">${escapeHtml(b.title)}</a></h3>
            <p>${escapeHtml(b.subtitle || "")}</p>
            <p style="margin-top:6px;">
              デフォルト名：<strong>${escapeHtml(b.default_name)}</strong><br>
              現行スレ数：${Number(b.active_threads || 0)}件
            </p>
          </div>`
        )
        .join("");
      sectionsHtml += `
        <div class="box-2ch-gray">
          <h2 style="margin:0 0 8px;font-size:17px;color:#004400;">■ ${escapeHtml(cat)}</h2>
          <div class="portal-grid">${cards}</div>
        </div>
      `;
    }

    els.main.innerHTML = `
      <div class="box-2ch">
        <div class="board-header">
          <h1 class="board-title">${escapeHtml(state.siteTitle)}</h1>
          <p class="board-subtitle">左のBBSMENU、または下の板一覧から板を選んでください。</p>
        </div>
      </div>
      ${sectionsHtml}
      <div class="box-2ch-gray" style="font-size:13px;">
        <strong>使い方メモ（旧2ちゃんねる仕様）</strong>
        <ul style="margin:6px 0 0;padding-left:20px;">
          <li>名前欄を空欄で送信すると、各板のデフォルト名（なんでも実況Jは「風吹けば名無し」）になります。</li>
          <li>メール欄に <code>sage</code> と入れて書き込むと、スレッドを上に上げずに進行できます。</li>
          <li>本文に <code>&gt;&gt;1</code> のように書くと、該当レスへのアンカーリンク＆ポップアップになります。</li>
          <li>名前に <code>名前#合言葉</code> と入れると <code>◆トリップ</code> が付与されます。</li>
        </ul>
      </div>
    `;
  }

  // =====================================================================
  // 板トップ（#/board/:slug）
  // =====================================================================
  async function renderBoardTop(slug) {
    state.currentBoardSlug = slug;
    state.currentThread = null;
    state.currentPosts = [];
    state.currentIndexes = null;
    state.previewPostMaps.clear();
    renderMenu();

    els.main.innerHTML = `<div class="box-2ch-gray">読み込み中…</div>`;

    let data;
    try {
      data = await API.getBoard(slug, { mode: "top" });
    } catch (err) {
      els.main.innerHTML = `<div class="notice-error">${escapeHtml(err.message)}</div>`;
      return;
    }

    const { board, threads, previews } = data;
    if (els.mobileTitle) els.mobileTitle.textContent = board.title;
    document.title = `${board.title} - ${state.siteTitle}`;

    // スレッド一覧リンクボックス（旧2ch板トップの上部）
    const indexLinksHtml =
      threads.length > 0
        ? threads
            .slice(0, 40)
            .map((t, idx) => {
              const lockTag = Number(t.is_locked) === 1 ? "★1000" : "";
              const targetHref =
                idx < 10
                  ? `#thread-preview-${t.id}`
                  : `#/thread/${t.id}`;
              return `<a href="${targetHref}" data-jump-preview="${
                idx < 10 ? t.id : ""
              }">${idx + 1}: ${escapeHtml(t.title)} (${t.res_count})${lockTag}</a>`;
            })
            .join("")
        : `<span>まだスレッドがありません。下のフォームから最初のスレッドを立ててください。</span>`;

    // 上位10スレのプレビュー
    const previewsHtml = previews
      .map((item, idx) => {
        const t = item.thread;
        const map = new Map();
        for (const p of item.posts) {
          map.set(Number(p.res_no), p);
        }
        state.previewPostMaps.set(Number(t.id), map);

        const firstPost = item.posts[0];
        const restPosts = item.posts.slice(1);
        const postsHtml =
          (firstPost
            ? renderPostHtml(firstPost, { threadId: t.id, interactive: false })
            : "") +
          (item.omitted_count > 0
            ? `<div class="omitted-notice">レス ${item.omitted_count} 件省略しています。すべて読むには「全部読む」をクリックしてください。</div>`
            : "") +
          restPosts
            .map((p) =>
              renderPostHtml(p, { threadId: t.id, interactive: false })
            )
            .join("");

        const isLocked = Number(t.is_locked) === 1;
        const quickFormHtml = isLocked
          ? `<div class="notice-info" style="margin-top:8px;">このスレッドは1000を超えたため書き込めません。</div>`
          : `
            <form class="post-form-box quick-reply-form" data-thread-id="${t.id}">
              <div class="form-row">
                <button type="submit" class="btn-submit-2ch">書き込む</button>
                <label>名前：<input type="text" name="name" class="input-2ch name-input" value="${escapeHtml(
                  state.prefs.name
                )}" placeholder="${escapeHtml(board.default_name)}" maxlength="64"></label>
                <label>E-mail：<input type="text" name="mail" class="input-2ch mail-input" value="${escapeHtml(
                  state.prefs.mail
                )}" placeholder="sage" maxlength="64"></label>
                <button type="button" class="btn-sage${
                  state.prefs.mail.toLowerCase().includes("sage") ? " active" : ""
                }" data-toggle-sage>sage</button>
              </div>
              <div class="form-row">
                <textarea name="body" class="textarea-2ch" rows="4" placeholder="ここに本文を入力（>>1 でアンカー）" maxlength="4000"></textarea>
              </div>
              <div class="quick-reply-status"></div>
            </form>
          `;

        return `
          <section class="thread-box" id="thread-preview-${t.id}">
            <h2 class="thread-title">
              【${idx + 1}:${t.res_count}】
              <a href="#/thread/${t.id}">${escapeHtml(t.title)}</a>
              ${isLocked ? '<span class="badge-lock">1000到達</span>' : ""}
            </h2>
            <div class="res-list">${postsHtml}</div>
            ${quickFormHtml}
            <div class="thread-box-links">
              <a href="#/thread/${t.id}">全部読む</a>
              <a href="#/thread/${t.id}/l50">最新50</a>
              <a href="#/thread/${t.id}/1-100">1-100</a>
              <a href="#/board/${encodeURIComponent(board.slug)}">板のトップ</a>
              <a href="javascript:void(0)" data-reload-board>リロード</a>
            </div>
          </section>
        `;
      })
      .join("");

    els.main.innerHTML = `
      <div class="box-2ch">
        <div class="board-header">
          <h1 class="board-title">${escapeHtml(board.title)}</h1>
          <p class="board-subtitle">${escapeHtml(board.subtitle || "")}</p>
        </div>
        ${
          board.local_rule
            ? `<div class="local-rule"><div class="local-rule-title">■ ローカルルール（デフォルト名：${escapeHtml(
                board.default_name
              )}）</div>${escapeHtml(board.local_rule)}</div>`
            : ""
        }
        <div class="thread-index-links">${indexLinksHtml}</div>
        <div class="thread-index-footer">
          <div>
            <a href="#/board/${encodeURIComponent(board.slug)}/subback">■ スレッド一覧はこちら（全${
              threads.length
            }件）</a>
            &nbsp;|&nbsp;
            <a href="#/board/${encodeURIComponent(board.slug)}/kako">■ 過去ログ（dat落ち）</a>
          </div>
          <div>
            <a href="#new-thread-box" data-scroll-new-thread>■ 新規スレッド作成へ ↓</a>
          </div>
        </div>
      </div>

      ${previewsHtml}

      <section class="post-form-box" id="new-thread-box">
        <h3 class="post-form-title">■ 新規スレッド作成（${escapeHtml(board.title)}）</h3>
        <form id="newThreadForm">
          <div class="form-row">
            <label>タイトル：<input type="text" name="title" class="input-2ch title-input" maxlength="64" required placeholder="スレッドタイトル（64文字以内）"></label>
          </div>
          <div class="form-row">
            <label>名前：<input type="text" name="name" class="input-2ch name-input" value="${escapeHtml(
              state.prefs.name
            )}" placeholder="${escapeHtml(board.default_name)}" maxlength="64"></label>
            <label>E-mail：<input type="text" name="mail" class="input-2ch mail-input" value="${escapeHtml(
              state.prefs.mail
            )}" placeholder="省略可" maxlength="64"></label>
          </div>
          <div class="form-row">
            <textarea name="body" class="textarea-2ch" rows="5" required maxlength="4000" placeholder="1レス目の本文を入力してください"></textarea>
          </div>
          <div class="form-row">
            <button type="submit" class="btn-submit-2ch">新規スレッド作成</button>
          </div>
          <div class="form-hint">※ 名前が空欄の場合は「${escapeHtml(
            board.default_name
          )}」になります。名前#合言葉 でトリップが付きます。</div>
          <div id="newThreadStatus"></div>
        </form>
      </section>
    `;

    bindBoardTopEvents(board.slug);
  }

  function bindBoardTopEvents(slug) {
    // プレビューへのスクロールジャンプ
    els.main.querySelectorAll("[data-jump-preview]").forEach((a) => {
      const pid = a.getAttribute("data-jump-preview");
      if (!pid) return;
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const target = document.getElementById(`thread-preview-${pid}`);
        if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });

    const scrollNew = els.main.querySelector("[data-scroll-new-thread]");
    if (scrollNew) {
      scrollNew.addEventListener("click", (e) => {
        e.preventDefault();
        const el = document.getElementById("new-thread-box");
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }

    els.main.querySelectorAll("[data-reload-board]").forEach((a) => {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        renderBoardTop(slug);
      });
    });

    bindSageButtons(els.main);

    // 簡易返信フォーム
    els.main.querySelectorAll(".quick-reply-form").forEach((form) => {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const threadId = form.getAttribute("data-thread-id");
        const statusEl = form.querySelector(".quick-reply-status");
        const btn = form.querySelector('button[type="submit"]');
        const name = form.name.value;
        const mail = form.mail.value;
        const body = form.body.value;

        savePrefs({ name, mail });
        btn.disabled = true;
        statusEl.innerHTML = `<div class="notice-info">書き込み中…</div>`;
        try {
          await API.createPost(threadId, { name, mail, body });
          window.location.hash = `#/thread/${threadId}/l50`;
        } catch (err) {
          statusEl.innerHTML = `<div class="notice-error">${escapeHtml(err.message)}</div>`;
          btn.disabled = false;
        }
      });
    });

    // 新規スレッド作成フォーム
    const newThreadForm = document.getElementById("newThreadForm");
    if (newThreadForm) {
      newThreadForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const statusEl = document.getElementById("newThreadStatus");
        const btn = newThreadForm.querySelector('button[type="submit"]');
        const title = newThreadForm.title.value;
        const name = newThreadForm.name.value;
        const mail = newThreadForm.mail.value;
        const body = newThreadForm.body.value;

        savePrefs({ name, mail });
        btn.disabled = true;
        statusEl.innerHTML = `<div class="notice-info">スレッドを作成しています…</div>`;

        try {
          const res = await API.createThread(slug, { title, name, mail, body });
          await refreshBoardsSilently();
          window.location.hash = `#/thread/${res.thread_id}`;
        } catch (err) {
          statusEl.innerHTML = `<div class="notice-error">${escapeHtml(err.message)}</div>`;
          btn.disabled = false;
        }
      });
    }
  }

  // =====================================================================
  // subback（全スレッド一覧 / 過去ログ）
  // =====================================================================
  async function renderSubback(slug, archived = false, query = "") {
    state.currentBoardSlug = slug;
    state.currentThread = null;
    state.currentPosts = [];
    state.currentIndexes = null;
    renderMenu();

    els.main.innerHTML = `<div class="box-2ch-gray">スレッド一覧を読み込み中…</div>`;

    let data;
    try {
      data = await API.getBoard(slug, { mode: "subback", archived, q: query });
    } catch (err) {
      els.main.innerHTML = `<div class="notice-error">${escapeHtml(err.message)}</div>`;
      return;
    }

    const { board, threads } = data;
    const modeLabel = archived ? "過去ログ（dat落ち）" : "スレッド一覧";
    if (els.mobileTitle) els.mobileTitle.textContent = `${board.title} - ${modeLabel}`;
    document.title = `${board.title} ${modeLabel} - ${state.siteTitle}`;

    const rowsHtml =
      threads.length > 0
        ? threads
            .map((t, i) => {
              const dt = new Date(Number(t.created_at)).toLocaleString("ja-JP", {
                timeZone: "Asia/Tokyo"
              });
              const badges =
                (Number(t.is_locked) === 1 ? '<span class="badge-lock">1000</span>' : "") +
                (Number(t.is_archived) === 1 ? '<span class="badge-lock">dat落ち</span>' : "");
              return `
                <tr>
                  <td>${i + 1}</td>
                  <td><a href="#/thread/${t.id}">${escapeHtml(t.title)}</a>${badges}</td>
                  <td style="text-align:right;">${t.res_count}</td>
                  <td style="text-align:right;">${t.momentum}</td>
                  <td>${escapeHtml(dt)}</td>
                </tr>
              `;
            })
            .join("")
        : `<tr><td colspan="5" style="text-align:center;">該当するスレッドはありません。</td></tr>`;

    els.main.innerHTML = `
      <div class="box-2ch">
        <div class="board-header">
          <h1 class="board-title">${escapeHtml(board.title)} — ${modeLabel}</h1>
        </div>
        <div style="margin-bottom:8px;font-size:13px;">
          <a href="#/board/${encodeURIComponent(slug)}">← 板のトップに戻る</a>
          &nbsp;|&nbsp;
          ${
            archived
              ? `<a href="#/board/${encodeURIComponent(slug)}/subback">現行スレッド一覧へ</a>`
              : `<a href="#/board/${encodeURIComponent(slug)}/kako">過去ログ（dat落ち）へ</a>`
          }
        </div>
        <form id="subbackSearchForm" class="subback-search">
          <input type="text" id="subbackSearchInput" class="input-2ch" value="${escapeHtml(
            query
          )}" placeholder="スレタイ検索…">
          <button type="submit" class="toolbar-btn">検索</button>
          ${query ? `<button type="button" id="subbackClearBtn" class="toolbar-btn">クリア</button>` : ""}
        </form>
        <div style="overflow-x:auto;">
          <table class="subback-table">
            <thead>
              <tr>
                <th style="width:45px;">#</th>
                <th>スレッドタイトル</th>
                <th style="width:65px;">レス</th>
                <th style="width:75px;">勢い</th>
                <th style="width:160px;">作成日時(JST)</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;

    const searchForm = document.getElementById("subbackSearchForm");
    searchForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = document.getElementById("subbackSearchInput").value.trim();
      renderSubback(slug, archived, q);
    });
    const clearBtn = document.getElementById("subbackClearBtn");
    if (clearBtn) {
      clearBtn.addEventListener("click", () => renderSubback(slug, archived, ""));
    }
  }

  // =====================================================================
  // スレッド表示画面（#/thread/:id/:range?）
  // =====================================================================
  async function renderThread(threadId, range = "all") {
    clearPopups();
    els.main.innerHTML = `<div class="box-2ch-gray">スレッドを読み込み中…</div>`;

    let data;
    try {
      data = await API.getThread(threadId, { range });
    } catch (err) {
      els.main.innerHTML = `<div class="notice-error">${escapeHtml(err.message)}</div>`;
      return;
    }

    const { thread, posts } = data;
    state.currentBoardSlug = thread.board_slug;
    state.currentThread = thread;
    state.currentPosts = posts;
    state.currentIndexes = buildThreadIndexes(posts);
    renderMenu();

    if (els.mobileTitle) els.mobileTitle.textContent = thread.title;
    document.title = `${thread.title} - ${thread.board_title} - ${state.siteTitle}`;

    const isLocked = Number(thread.is_locked) === 1 || Number(thread.is_archived) === 1;

    const toolbarHtml = `
      <div class="thread-toolbar">
        <a href="#/board/${encodeURIComponent(thread.board_slug)}">■ 板に戻る（${escapeHtml(
          thread.board_title
        )}）</a>
        <a href="#/thread/${thread.id}"${range === "all" ? ' style="font-weight:700;"' : ""}>全部</a>
        <a href="#/thread/${thread.id}/l50"${range === "l50" ? ' style="font-weight:700;"' : ""}>最新50</a>
        <a href="#/thread/${thread.id}/1-100"${range === "1-100" ? ' style="font-weight:700;"' : ""}>1-100</a>
        <span class="spacer"></span>
        <button type="button" class="toolbar-btn${
          state.aaPreserve ? " active" : ""
        }" data-toggle-aa>AA保護: ${state.aaPreserve ? "ON" : "OFF"}</button>
        <button type="button" class="toolbar-btn" data-load-new>新着レス読み込み</button>
      </div>
    `;

    const postsHtml = posts
      .map((p) =>
        renderPostHtml(p, {
          threadId: thread.id,
          indexes: state.currentIndexes,
          interactive: true
        })
      )
      .join("");

    const formHtml = isLocked
      ? `<div class="notice-error">${
          Number(thread.is_archived) === 1
            ? "このスレッドは dat落ち（過去ログ）のため、これ以上書き込めません。"
            : "このスレッドは 1000 を超えたため、これ以上書き込めません。新しいスレッドを立ててください。"
        }</div>`
      : `
        <section class="post-form-box" id="replyFormBox">
          <form id="replyForm">
            <div class="form-row">
              <button type="submit" class="btn-submit-2ch">書き込む</button>
              <label>名前：<input type="text" name="name" id="replyName" class="input-2ch name-input" value="${escapeHtml(
                state.prefs.name
              )}" placeholder="${escapeHtml(
                thread.board_default_name || "風吹けば名無し"
              )}" maxlength="64"></label>
              <label>E-mail：<input type="text" name="mail" id="replyMail" class="input-2ch mail-input" value="${escapeHtml(
                state.prefs.mail
              )}" placeholder="sage" maxlength="64"></label>
              <button type="button" class="btn-sage${
                state.prefs.mail.toLowerCase().includes("sage") ? " active" : ""
              }" data-toggle-sage>sage</button>
            </div>
            <div class="form-row">
              <textarea name="body" id="replyBody" class="textarea-2ch" rows="5" maxlength="4000" required placeholder="ここに本文を入力（レス番号クリックで >>N を挿入できます）"></textarea>
            </div>
            <div class="form-hint">
              ※ 名前空欄＝${escapeHtml(
                thread.board_default_name || "風吹けば名無し"
              )} ／ メール欄に <code>sage</code> で上げずに進行 ／ <code>名前#合言葉</code> でトリップ
            </div>
            <div id="replyStatus"></div>
          </form>
        </section>
      `;

    els.main.innerHTML = `
      <div class="thread-box">
        ${toolbarHtml}
        <h1 class="thread-title">${escapeHtml(thread.title)}
          <span style="font-size:13px;color:#555;font-weight:400;">（${thread.res_count}レス）</span>
          ${Number(thread.is_archived) === 1 ? '<span class="badge-lock">dat落ち</span>' : ""}
          ${Number(thread.is_locked) === 1 ? '<span class="badge-lock">書き込み終了</span>' : ""}
        </h1>
        <div class="res-list" id="threadResList">${postsHtml}</div>
        <div id="reloadStatus"></div>
        ${toolbarHtml}
        ${formHtml}
      </div>
    `;

    bindThreadEvents(thread.id, range);
  }

  function bindThreadEvents(threadId, range) {
    bindSageButtons(els.main);

    // AA保護トグル
    els.main.querySelectorAll("[data-toggle-aa]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.aaPreserve = !state.aaPreserve;
        savePrefs({ aaPreserve: state.aaPreserve });
        document.body.classList.toggle("aa-preserve", state.aaPreserve);
        els.main.querySelectorAll("[data-toggle-aa]").forEach((b) => {
          b.classList.toggle("active", state.aaPreserve);
          b.textContent = `AA保護: ${state.aaPreserve ? "ON" : "OFF"}`;
        });
      });
    });

    // 新着レス差分読み込み
    els.main.querySelectorAll("[data-load-new]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const statusEl = document.getElementById("reloadStatus");
        const maxResNo = state.currentPosts.reduce(
          (max, p) => Math.max(max, Number(p.res_no)),
          0
        );
        btn.disabled = true;
        try {
          const res = await API.getThread(threadId, { after: maxResNo });
          if (res.posts && res.posts.length > 0) {
            state.currentThread = res.thread;
            state.currentPosts = [...state.currentPosts, ...res.posts];
            state.currentIndexes = buildThreadIndexes(state.currentPosts);
            const listEl = document.getElementById("threadResList");
            if (listEl) {
              listEl.innerHTML = state.currentPosts
                .map((p) =>
                  renderPostHtml(p, {
                    threadId,
                    indexes: state.currentIndexes,
                    interactive: true
                  })
                )
                .join("");
            }
            if (statusEl) {
              statusEl.innerHTML = `<div class="notice-ok">新着レス ${res.posts.length} 件を読み込みました。</div>`;
            }
            if (Number(res.thread.is_locked) === 1) {
              renderThread(threadId, range);
              return;
            }
          } else if (statusEl) {
            statusEl.innerHTML = `<div class="notice-info">新着レスはありませんでした。</div>`;
          }
        } catch (err) {
          if (statusEl) {
            statusEl.innerHTML = `<div class="notice-error">${escapeHtml(err.message)}</div>`;
          }
        } finally {
          btn.disabled = false;
        }
      });
    });

    // 返信フォーム送信
    const replyForm = document.getElementById("replyForm");
    if (replyForm) {
      replyForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const statusEl = document.getElementById("replyStatus");
        const btn = replyForm.querySelector('button[type="submit"]');
        const name = replyForm.name.value;
        const mail = replyForm.mail.value;
        const body = replyForm.body.value;

        savePrefs({ name, mail });
        btn.disabled = true;
        statusEl.innerHTML = `<div class="notice-info">書き込んでいます…</div>`;

        try {
          const result = await API.createPost(threadId, { name, mail, body });
          replyForm.body.value = "";
          await renderThread(threadId, range === "1-100" ? "all" : range);
          const newEl = document.getElementById(`res-${result.res_no}`);
          if (newEl) {
            newEl.classList.add("highlighted");
            newEl.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        } catch (err) {
          statusEl.innerHTML = `<div class="notice-error">${escapeHtml(err.message)}</div>`;
          btn.disabled = false;
        }
      });
    }
  }

  function bindSageButtons(root) {
    root.querySelectorAll("[data-toggle-sage]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const form = btn.closest("form");
        if (!form || !form.mail) return;
        const current = form.mail.value.trim();
        if (current.toLowerCase() === "sage") {
          form.mail.value = "";
          btn.classList.remove("active");
        } else {
          form.mail.value = "sage";
          btn.classList.add("active");
        }
        savePrefs({ mail: form.mail.value });
      });
    });
  }

  // =====================================================================
  // ルーター
  // =====================================================================
  async function handleRoute() {
    clearPopups();
    if (!API.getBase()) {
      renderApiSetupNotice("");
      return;
    }

    if (state.boards.length === 0) {
      try {
        await refreshBoardsSilently();
      } catch (err) {
        renderApiSetupNotice(err.message);
        return;
      }
    }

    const hash = window.location.hash || "#/";
    const route = hash.replace(/^#/, "");

    const threadMatch = route.match(/^\/thread\/(\d+)(?:\/(all|l50|1-100))?$/);
    if (threadMatch) {
      await renderThread(Number(threadMatch[1]), threadMatch[2] || "all");
      return;
    }

    const subbackMatch = route.match(/^\/board\/([a-z0-9_-]+)\/(subback|kako)$/);
    if (subbackMatch) {
      await renderSubback(subbackMatch[1], subbackMatch[2] === "kako");
      return;
    }

    const boardMatch = route.match(/^\/board\/([a-z0-9_-]+)$/);
    if (boardMatch) {
      await renderBoardTop(boardMatch[1]);
      return;
    }

    renderPortal();
  }

  async function refreshBoardsSilently() {
    const data = await API.getBoards();
    state.siteTitle = data.site_title || "tinywand BBS";
    state.boards = data.boards || [];
    renderMenu();
  }

  async function boot() {
    if (!API.getBase()) {
      renderMenu();
      renderApiSetupNotice("");
      return;
    }
    try {
      await refreshBoardsSilently();
      await handleRoute();
    } catch (err) {
      renderMenu();
      renderApiSetupNotice(err.message);
    }
  }

  window.addEventListener("hashchange", handleRoute);
  boot();
})();
