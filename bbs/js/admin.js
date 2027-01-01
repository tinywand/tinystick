(function () {
  "use strict";

  const { escapeHtml } = window.BBS_FORMAT;
  const API = window.BBS_API;
  const TOKEN_KEY = "tinywand_bbs_admin_token";

  let token = "";
  try {
    token = sessionStorage.getItem(TOKEN_KEY) || "";
  } catch {
    token = "";
  }

  let overview = null;
  let activeInspectThreadId = null;

  const els = {
    msg: document.getElementById("adminGlobalMsg"),
    loginSection: document.getElementById("loginSection"),
    dashboardSection: document.getElementById("dashboardSection"),
    logoutWrap: document.getElementById("logoutWrap"),
    logoutBtn: document.getElementById("logoutBtn"),
    loginForm: document.getElementById("adminLoginForm"),
    passwordInput: document.getElementById("adminPasswordInput"),
    boardForm: document.getElementById("boardForm"),
    boardFormReset: document.getElementById("boardFormReset"),
    boardsTableBody: document.getElementById("boardsTableBody"),
    threadsTableBody: document.getElementById("threadsTableBody"),
    threadInspector: document.getElementById("threadInspector"),
    ngForm: document.getElementById("ngForm"),
    ngTableBody: document.getElementById("ngTableBody"),
    banForm: document.getElementById("banForm"),
    bansTableBody: document.getElementById("bansTableBody"),
    capForm: document.getElementById("capForm"),
    capsTableBody: document.getElementById("capsTableBody"),
    settingsForm: document.getElementById("settingsForm")
  };

  function showMessage(text, isError = false) {
    if (!text) {
      els.msg.innerHTML = "";
      return;
    }
    els.msg.innerHTML = `<div class="${isError ? "notice-error" : "notice-ok"}">${escapeHtml(
      text
    )}</div>`;
  }

  function adminReq(path, options = {}) {
    return API.request(path, {
      ...options,
      headers: {
        ...(options.headers || {}),
        Authorization: `Bearer ${token}`
      }
    });
  }

  function setLoggedIn(newToken) {
    token = newToken || "";
    try {
      if (token) sessionStorage.setItem(TOKEN_KEY, token);
      else sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // ignore
    }
    const ok = Boolean(token);
    els.loginSection.style.display = ok ? "none" : "block";
    els.dashboardSection.style.display = ok ? "block" : "none";
    els.logoutWrap.style.display = ok ? "inline" : "none";
  }

  // タブ切り替え
  document.querySelectorAll(".admin-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-tab");
      document
        .querySelectorAll(".admin-tab")
        .forEach((b) => b.classList.toggle("active", b === btn));
      document
        .querySelectorAll(".admin-panel")
        .forEach((p) => p.classList.toggle("active", p.id === `panel-${target}`));
    });
  });

  // ログイン
  els.loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    showMessage("");
    try {
      const res = await API.request("/api/admin/login", {
        method: "POST",
        body: { password: els.passwordInput.value }
      });
      els.passwordInput.value = "";
      setLoggedIn(res.token);
      await loadOverview();
      showMessage("ログインしました。");
    } catch (err) {
      showMessage(err.message, true);
    }
  });

  els.logoutBtn.addEventListener("click", () => {
    setLoggedIn("");
    showMessage("ログアウトしました。");
  });

  async function loadOverview() {
    try {
      overview = await adminReq("/api/admin/overview");
      renderBoards();
      renderThreads();
      renderNgWords();
      renderBans();
      renderCaps();
      renderSettings();
    } catch (err) {
      if (err.status === 401) {
        setLoggedIn("");
      }
      showMessage(err.message, true);
    }
  }

  // 1. 板管理
  function renderBoards() {
    const rows = (overview.boards || [])
      .map(
        (b) => `
      <tr>
        <td>${b.sort_order}</td>
        <td class="mono">${escapeHtml(b.slug)}</td>
        <td>${escapeHtml(b.category)}</td>
        <td>${escapeHtml(b.title)}</td>
        <td>${escapeHtml(b.default_name)}</td>
        <td>${b.thread_count || 0}</td>
        <td>${Number(b.is_archived) === 1 ? "非表示" : "公開中"}</td>
        <td>
          <button type="button" class="btn-mini" data-edit-board="${escapeHtml(
            b.slug
          )}">編集</button>
        </td>
      </tr>`
      )
      .join("");
    els.boardsTableBody.innerHTML = rows;

    els.boardsTableBody.querySelectorAll("[data-edit-board]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const slug = btn.getAttribute("data-edit-board");
        const b = overview.boards.find((x) => x.slug === slug);
        if (!b) return;
        els.boardForm.slug.value = b.slug;
        els.boardForm.category.value = b.category;
        els.boardForm.title.value = b.title;
        els.boardForm.subtitle.value = b.subtitle || "";
        els.boardForm.default_name.value = b.default_name || "風吹けば名無し";
        els.boardForm.sort_order.value = b.sort_order;
        els.boardForm.is_archived.checked = Number(b.is_archived) === 1;
        els.boardForm.local_rule.value = b.local_rule || "";
        els.boardForm.scrollIntoView({ behavior: "smooth" });
      });
    });
  }

  els.boardFormReset.addEventListener("click", () => {
    els.boardForm.reset();
    els.boardForm.default_name.value = "風吹けば名無し";
    els.boardForm.sort_order.value = "100";
  });

  els.boardForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await adminReq("/api/admin/boards", {
        method: "POST",
        body: {
          slug: els.boardForm.slug.value,
          category: els.boardForm.category.value,
          title: els.boardForm.title.value,
          subtitle: els.boardForm.subtitle.value,
          default_name: els.boardForm.default_name.value,
          sort_order: Number(els.boardForm.sort_order.value),
          is_archived: els.boardForm.is_archived.checked,
          local_rule: els.boardForm.local_rule.value
        }
      });
      showMessage("板を保存しました。");
      await loadOverview();
    } catch (err) {
      showMessage(err.message, true);
    }
  });

  // 2. スレッド・削除人
  function renderThreads() {
    const rows = (overview.threads || [])
      .map((t) => {
        const flags = [];
        if (Number(t.is_locked) === 1) flags.push("ロック");
        if (Number(t.is_archived) === 1) flags.push("dat落ち");
        if (Number(t.is_deleted) === 1) flags.push("削除済");
        return `
        <tr>
          <td>${t.id}</td>
          <td>${escapeHtml(t.board_title || t.board_slug)}</td>
          <td>${escapeHtml(t.title)}</td>
          <td>${t.res_count}</td>
          <td>${flags.join(" / ") || "現行"}</td>
          <td>
            <button type="button" class="btn-mini ok" data-inspect-thread="${t.id}">レス確認</button>
            <button type="button" class="btn-mini" data-toggle-lock="${t.id}" data-val="${
          Number(t.is_locked) === 1 ? 0 : 1
        }">${Number(t.is_locked) === 1 ? "ロック解除" : "ロック"}</button>
            <button type="button" class="btn-mini" data-toggle-archive="${t.id}" data-val="${
          Number(t.is_archived) === 1 ? 0 : 1
        }">${Number(t.is_archived) === 1 ? "dat復帰" : "dat落ち"}</button>
            <button type="button" class="btn-mini danger" data-toggle-delete="${t.id}" data-val="${
          Number(t.is_deleted) === 1 ? 0 : 1
        }">${Number(t.is_deleted) === 1 ? "復元" : "スレ削除"}</button>
          </td>
        </tr>`;
      })
      .join("");
    els.threadsTableBody.innerHTML =
      rows || `<tr><td colspan="6" style="text-align:center;">スレッドはまだありません。</td></tr>`;

    els.threadsTableBody.querySelectorAll("[data-inspect-thread]").forEach((btn) => {
      btn.addEventListener("click", () => {
        inspectThread(Number(btn.getAttribute("data-inspect-thread")));
      });
    });

    const bindStatus = (attr, field) => {
      els.threadsTableBody.querySelectorAll(`[${attr}]`).forEach((btn) => {
        btn.addEventListener("click", async () => {
          const tid = Number(btn.getAttribute(attr));
          const val = Number(btn.getAttribute("data-val")) === 1;
          try {
            await adminReq(`/api/admin/threads/${tid}/status`, {
              method: "POST",
              body: { [field]: val }
            });
            showMessage(`スレッド #${tid} の状態を更新しました。`);
            await loadOverview();
          } catch (err) {
            showMessage(err.message, true);
          }
        });
      });
    };
    bindStatus("data-toggle-lock", "is_locked");
    bindStatus("data-toggle-archive", "is_archived");
    bindStatus("data-toggle-delete", "is_deleted");
  }

  async function inspectThread(threadId) {
    activeInspectThreadId = threadId;
    els.threadInspector.innerHTML = `<div class="notice-info">レスを読み込み中…</div>`;
    try {
      const data = await adminReq(`/api/admin/threads/${threadId}/posts`);
      const rows = (data.posts || [])
        .map((p) => {
          const modeLabel =
            Number(p.delete_mode) === 1
              ? "あぼーん"
              : Number(p.delete_mode) === 2
              ? "透明あぼーん"
              : "表示";
          return `
          <tr>
            <td>${p.res_no}</td>
            <td>
              <strong>${escapeHtml(p.name)}</strong> ${escapeHtml(p.trip || "")} ${escapeHtml(
            p.cap_label || ""
          )}<br>
              <span class="mono">${escapeHtml(p.date_str)} ID:${escapeHtml(p.daily_id)}</span><br>
              <span class="mono" style="color:#666;">IP:${escapeHtml(p.ip_hash || "-")}</span>
            </td>
            <td style="white-space:pre-wrap;max-width:420px;word-break:break-word;">${escapeHtml(
              p.body
            )}</td>
            <td>${modeLabel}</td>
            <td>
              <button type="button" class="btn-mini ok" data-post-del="${p.id}" data-mode="0">復元</button>
              <button type="button" class="btn-mini danger" data-post-del="${p.id}" data-mode="1">あぼーん</button>
              <button type="button" class="btn-mini danger" data-post-del="${p.id}" data-mode="2">透明</button>
              ${
                p.ip_hash && p.ip_hash !== "system"
                  ? `<button type="button" class="btn-mini danger" data-quick-ban="${escapeHtml(
                      p.ip_hash
                    )}">IPアク禁</button>`
                  : ""
              }
            </td>
          </tr>`;
        })
        .join("");

      els.threadInspector.innerHTML = `
        <h3 style="margin:0 0 6px;font-size:15px;color:#cc0000;">スレッド #${data.thread.id}：${escapeHtml(
        data.thread.title
      )}</h3>
        <div style="overflow-x:auto;">
          <table class="admin-table">
            <thead><tr><th>No</th><th>投稿者 / ID / IPハッシュ</th><th>本文（元データ）</th><th>状態</th><th>操作</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;

      els.threadInspector.querySelectorAll("[data-post-del]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const postId = Number(btn.getAttribute("data-post-del"));
          const mode = Number(btn.getAttribute("data-mode"));
          try {
            await adminReq(`/api/admin/posts/${postId}/delete`, {
              method: "POST",
              body: { delete_mode: mode }
            });
            showMessage("レスの表示状態を更新しました。");
            inspectThread(activeInspectThreadId);
          } catch (err) {
            showMessage(err.message, true);
          }
        });
      });

      els.threadInspector.querySelectorAll("[data-quick-ban]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const ipHash = btn.getAttribute("data-quick-ban");
          if (!confirm(`IPハッシュ ${ipHash} をアク禁にしますか？`)) return;
          try {
            await adminReq("/api/admin/bans", {
              method: "POST",
              body: { ip_hash: ipHash, reason: "荒らし行為のためアクセス規制" }
            });
            showMessage("アク禁を登録しました。");
            await loadOverview();
          } catch (err) {
            showMessage(err.message, true);
          }
        });
      });
    } catch (err) {
      els.threadInspector.innerHTML = `<div class="notice-error">${escapeHtml(
        err.message
      )}</div>`;
    }
  }

  // 3. NGワード
  function renderNgWords() {
    els.ngTableBody.innerHTML =
      (overview.ng_words || [])
        .map(
          (w) => `
      <tr>
        <td>${w.id}</td>
        <td class="mono">${escapeHtml(w.word)}</td>
        <td>${Number(w.is_regex) === 1 ? "正規表現" : "部分一致"}</td>
        <td>${escapeHtml(w.note || "")}</td>
        <td><button type="button" class="btn-mini danger" data-del-ng="${w.id}">削除</button></td>
      </tr>`
        )
        .join("") || `<tr><td colspan="5" style="text-align:center;">登録なし</td></tr>`;

    els.ngTableBody.querySelectorAll("[data-del-ng]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await adminReq(`/api/admin/ng-words/${btn.getAttribute("data-del-ng")}`, {
            method: "DELETE"
          });
          showMessage("NGワードを削除しました。");
          await loadOverview();
        } catch (err) {
          showMessage(err.message, true);
        }
      });
    });
  }

  els.ngForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await adminReq("/api/admin/ng-words", {
        method: "POST",
        body: {
          word: els.ngForm.word.value,
          note: els.ngForm.note.value,
          is_regex: els.ngForm.is_regex.checked
        }
      });
      els.ngForm.reset();
      showMessage("NGワードを登録しました。");
      await loadOverview();
    } catch (err) {
      showMessage(err.message, true);
    }
  });

  // 4. アク禁
  function renderBans() {
    els.bansTableBody.innerHTML =
      (overview.banned_ips || [])
        .map((b) => {
          const exp = b.expires_at
            ? new Date(Number(b.expires_at)).toLocaleString("ja-JP", {
                timeZone: "Asia/Tokyo"
              })
            : "無期限";
          return `
        <tr>
          <td class="mono">${escapeHtml(b.ip_hash)}</td>
          <td>${escapeHtml(b.reason || "")}</td>
          <td>${escapeHtml(exp)}</td>
          <td><button type="button" class="btn-mini ok" data-del-ban="${escapeHtml(
            b.ip_hash
          )}">解除</button></td>
        </tr>`;
        })
        .join("") || `<tr><td colspan="4" style="text-align:center;">規制中のIPはありません</td></tr>`;

    els.bansTableBody.querySelectorAll("[data-del-ban]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await adminReq(`/api/admin/bans/${btn.getAttribute("data-del-ban")}`, {
            method: "DELETE"
          });
          showMessage("アク禁を解除しました。");
          await loadOverview();
        } catch (err) {
          showMessage(err.message, true);
        }
      });
    });
  }

  els.banForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await adminReq("/api/admin/bans", {
        method: "POST",
        body: {
          ip_hash: els.banForm.ip_hash.value,
          reason: els.banForm.reason.value,
          hours: els.banForm.hours.value
        }
      });
      els.banForm.reset();
      showMessage("アク禁を登録しました。");
      await loadOverview();
    } catch (err) {
      showMessage(err.message, true);
    }
  });

  // 5. キャップ
  function renderCaps() {
    els.capsTableBody.innerHTML =
      (overview.caps || [])
        .map(
          (c) => `
      <tr>
        <td>${c.id}</td>
        <td style="font-weight:700;color:${escapeHtml(c.color || "#B00020")};">${escapeHtml(
            c.display_name
          )}</td>
        <td class="mono">${escapeHtml(c.color || "#B00020")}</td>
        <td>${Number(c.hide_id) === 1 ? "???にする" : "通常ID"}</td>
        <td><button type="button" class="btn-mini danger" data-del-cap="${c.id}">削除</button></td>
      </tr>`
        )
        .join("") || `<tr><td colspan="5" style="text-align:center;">登録されたキャップはありません</td></tr>`;

    els.capsTableBody.querySelectorAll("[data-del-cap]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await adminReq(`/api/admin/caps/${btn.getAttribute("data-del-cap")}`, {
            method: "DELETE"
          });
          showMessage("キャップを削除しました。");
          await loadOverview();
        } catch (err) {
          showMessage(err.message, true);
        }
      });
    });
  }

  els.capForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await adminReq("/api/admin/caps", {
        method: "POST",
        body: {
          cap_key: els.capForm.cap_key.value,
          display_name: els.capForm.display_name.value,
          color: els.capForm.color.value,
          hide_id: els.capForm.hide_id.checked
        }
      });
      els.capForm.cap_key.value = "";
      showMessage("キャップを発行しました。");
      await loadOverview();
    } catch (err) {
      showMessage(err.message, true);
    }
  });

  // 6. 設定
  function renderSettings() {
    const s = overview.settings || {};
    els.settingsForm.site_title.value = s.site_title || "tinywand BBS";
    els.settingsForm.post_cooldown_sec.value = s.post_cooldown_sec || "10";
    els.settingsForm.thread_cooldown_sec.value = s.thread_cooldown_sec || "180";
    els.settingsForm.over1000_name.value = s.over1000_name || "１００１";
    els.settingsForm.over1000_body.value =
      s.over1000_body ||
      "このスレッドは１０００を超えました。\nもう書けないので、新しいスレッドを立ててくださいです。。。";
  }

  els.settingsForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await adminReq("/api/admin/settings", {
        method: "PUT",
        body: {
          site_title: els.settingsForm.site_title.value,
          post_cooldown_sec: els.settingsForm.post_cooldown_sec.value,
          thread_cooldown_sec: els.settingsForm.thread_cooldown_sec.value,
          over1000_name: els.settingsForm.over1000_name.value,
          over1000_body: els.settingsForm.over1000_body.value
        }
      });
      showMessage("設定を保存しました。");
      await loadOverview();
    } catch (err) {
      showMessage(err.message, true);
    }
  });

  if (token) {
    setLoggedIn(token);
    loadOverview();
  }
})();
