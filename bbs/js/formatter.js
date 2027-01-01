(function () {
  "use strict";

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /**
   * 本文中のアンカー（>>1 / >>1-5）を抽出
   */
  function extractAnchors(body) {
    const refs = new Set();
    const text = String(body || "");
    const re = />>(\d{1,4})(?:-(\d{1,4}))?/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const start = Number(m[1]);
      const end = m[2] ? Math.min(Number(m[2]), start + 20) : start;
      for (let n = start; n <= end; n++) {
        if (n >= 1 && n <= 1001) refs.add(n);
      }
    }
    return [...refs];
  }

  /**
   * レス一覧から「被アンカーマップ」と「同一IDマップ」を構築
   */
  function buildThreadIndexes(posts) {
    const byResNo = new Map();
    const backrefs = new Map();
    const byDailyId = new Map();

    for (const post of posts || []) {
      byResNo.set(Number(post.res_no), post);

      if (post.daily_id && post.daily_id !== "???" && post.daily_id !== "SYSTEM") {
        if (!byDailyId.has(post.daily_id)) {
          byDailyId.set(post.daily_id, []);
        }
        byDailyId.get(post.daily_id).push(Number(post.res_no));
      }

      if (Number(post.delete_mode) === 0) {
        for (const target of extractAnchors(post.body)) {
          if (target === Number(post.res_no)) continue;
          if (!backrefs.has(target)) {
            backrefs.set(target, []);
          }
          const list = backrefs.get(target);
          if (!list.includes(Number(post.res_no))) {
            list.push(Number(post.res_no));
          }
        }
      }
    }

    return { byResNo, backrefs, byDailyId };
  }

  /**
   * 本文を安全なHTMLへ変換（アンカー・URL自動リンク・> 引用装飾）
   */
  function formatBodyHtml(body, threadId) {
    const lines = String(body || "").split("\n");
    const renderedLines = lines.map((rawLine) => {
      let html = escapeHtml(rawLine);

      // URL自動リンク化
      html = html.replace(
        /(https?:\/\/[^\s<>"'）)」』】、。]+)/g,
        (url) =>
          `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`
      );

      // アンカー >>1 / >>1-5 のリンク化
      html = html.replace(
        /&gt;&gt;(\d{1,4})(?:-(\d{1,4}))?/g,
        (match, start, end) => {
          const endAttr = end ? ` data-res-end="${end}"` : "";
          const tidAttr = threadId ? ` data-thread-id="${threadId}"` : "";
          return `<a class="anchor-link" href="#res-${start}" data-res-start="${start}"${endAttr}${tidAttr}>${match}</a>`;
        }
      );

      // 行頭の単一引用（> ...、ただし >>1 除く）
      if (/^&gt;(?!&gt;\d)/.test(html)) {
        return `<span class="quote-line">${html}</span>`;
      }

      return html;
    });

    return renderedLines.join("\n");
  }

  /**
   * 名前部分のHTML生成（旧2ch準拠: mail有で青リンク、無で緑太字、トリップ・キャップ対応）
   */
  function formatNameHtml(post) {
    if (Number(post.delete_mode) === 1) {
      return `<span class="res-name">あぼーん</span>`;
    }

    const parts = [];
    if (post.name) {
      parts.push(escapeHtml(post.name));
    }
    if (post.trip) {
      parts.push(`<span class="res-trip">${escapeHtml(post.trip)}</span>`);
    }
    if (post.cap_label) {
      const color = /^#[0-9a-fA-F]{6}$/.test(post.cap_color || "")
        ? post.cap_color
        : "#B00020";
      parts.push(
        `<span class="res-cap" style="color:${color}">${escapeHtml(post.cap_label)}</span>`
      );
    }

    const inner = parts.join(" ").trim() || "名無しさん";
    const mail = String(post.mail || "").trim();

    if (mail) {
      const safeMail = escapeHtml(mail);
      const isSage = mail.toLowerCase().includes("sage");
      const mailHint = isSage ? `<span class="res-mail-hint">[sage]</span>` : "";
      return (
        `<a class="res-name-mail" href="mailto:${safeMail}" title="mailto:${safeMail}" onclick="return false;">${inner}</a>` +
        mailHint
      );
    }

    return `<span class="res-name">${inner}</span>`;
  }

  /**
   * 1レス全体のHTML生成
   * フォーマット: 1 名前：風吹けば名無し ：2027/01/01(金) 13:36:00.12 ID:XyZ123ab
   */
  function renderPostHtml(post, options = {}) {
    const { threadId = null, indexes = null, interactive = true } = options;
    const resNo = Number(post.res_no);
    const nameHtml = formatNameHtml(post);

    let idHtml = "";
    if (post.daily_id) {
      const idCount =
        indexes && indexes.byDailyId.has(post.daily_id)
          ? indexes.byDailyId.get(post.daily_id).length
          : 0;
      const multiClass = idCount >= 2 ? " res-id-multi" : "";
      const countText = idCount >= 2 ? `(${idCount})` : "";
      const idAttr =
        interactive && idCount >= 1
          ? ` data-daily-id="${escapeHtml(post.daily_id)}" title="同じIDのレスを表示"`
          : "";
      idHtml = ` <span class="res-id${multiClass}"${idAttr}>ID:${escapeHtml(post.daily_id)}${countText}</span>`;
    }

    let backrefHtml = "";
    if (interactive && indexes && indexes.backrefs.has(resNo)) {
      const refs = indexes.backrefs.get(resNo);
      backrefHtml = `<button type="button" class="backref-badge" data-backref-for="${resNo}" title="このレスへの返信を表示">返信(${refs.length})</button>`;
    }

    const resNoHtml = interactive
      ? `<a class="res-no-link" href="#res-${resNo}" data-quote-res="${resNo}" title="クリックで >>${resNo} を入力欄に挿入">${resNo}</a>`
      : `<span class="res-no-link">${resNo}</span>`;

    const isAborn = Number(post.delete_mode) === 1;
    const bodyHtml = isAborn
      ? "あぼーん"
      : formatBodyHtml(post.body, threadId);

    return `<article class="res-item" id="res-${resNo}" data-res-no="${resNo}">
  <div class="res-header">${resNoHtml} 名前：${nameHtml} ：<span class="res-date">${escapeHtml(post.date_str)}</span>${idHtml}${backrefHtml}</div>
  <div class="res-body${isAborn ? " is-aborn" : ""}">${bodyHtml}</div>
</article>`;
  }

  window.BBS_FORMAT = {
    escapeHtml,
    extractAnchors,
    buildThreadIndexes,
    formatBodyHtml,
    renderPostHtml
  };
})();
