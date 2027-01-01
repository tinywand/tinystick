(async () => {
  "use strict";

  const {
    MAX_STORAGE_BYTES,
    MAX_PAGES,
    getStorageUsage,
    getPages,
    createPage,
    renamePage,
    getBlocks,
    createTextBlock,
    updateTextBlock,
    uploadFileBlock,
    getSignedUrls,
    downloadStorageFile,
    deleteBlock,
    deletePage,
    updateBlockSortOrders
  } = await import("./transfer-api.js?v=20261226a");

  const $ = (s) => document.querySelector(s);

  const PREVIEWABLE_IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;
  const PREVIEWABLE_IMAGE_MIME = new Set([
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif"
  ]);
  const ALLOWED_IMAGE_EXT = /\.(png|jpe?g|webp|gif|heic|heif)$/i;
  const ALLOWED_IMAGE_MIME = new Set([
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
    "image/heic",
    "image/heif"
  ]);
  const ALLOWED_FILE_EXT =
    /\.(pdf|zip|txt|html|css|js|docx?|xlsx?|pptx?|png|jpe?g|webp|gif|heic|heif)$/i;

  let pages = [];
  let active = null;
  let blocks = [];
  let usedBytes = 0;
  let signedUrlMap = new Map();
  let busy = false;
  let dragDepth = 0;

  const pendingSaves = new Map();

  const icons = {
    copy: '<rect x="8" y="8" width="12" height="12" rx="1"/><path d="M16 8V4H4v12h4"/>',
    paste: '<rect x="5" y="5" width="14" height="16" rx="2"/><path d="M9 5V3h6v2M9 10h6M9 14h6"/>',
    full: '<path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5"/>'
  };

  function say(message, error = false) {
    const el = $("#status");

    if (!el) return;

    el.textContent = message;
    el.style.color = error ? "#dc2626" : "";
  }

  function currentPage() {
    return pages.find(p => p.id === active);
  }

  function getTextBlocks() {
    return blocks.filter(b => b.block_type === "text");
  }

  function getMediaBlocks() {
    return blocks
      .filter(b => b.block_type !== "text")
      .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
  }

  function formatBytes(bytes = 0) {
    const value = Number(bytes) || 0;

    if (value < 1024) {
      return value + " B";
    }

    if (value < 1024 * 1024) {
      return (value / 1024).toFixed(1) + " KB";
    }

    return (value / (1024 * 1024)).toFixed(2) + " MB";
  }

  function updateUsageDisplay() {
    const el = $("#storageUsage");

    if (!el) return;

    const usedMb = (usedBytes / (1024 * 1024)).toFixed(2);
    const maxMb = (MAX_STORAGE_BYTES / (1024 * 1024)).toFixed(0);

    el.textContent = `容量: ${usedMb} MB / ${maxMb} MB`;
    el.classList.toggle("at-limit", usedBytes >= MAX_STORAGE_BYTES);
    el.classList.toggle(
      "near-limit",
      usedBytes >= MAX_STORAGE_BYTES * 0.8 && usedBytes < MAX_STORAGE_BYTES
    );
  }

  async function refreshUsage() {
    usedBytes = await getStorageUsage();
    updateUsageDisplay();
  }

  function setUploadProgress(visible, text = "", countText = "", percent = 0) {
    const box = $("#uploadProgress");

    if (!box) return;

    box.hidden = !visible;

    if (!visible) return;

    const textEl = $("#uploadProgressText");
    const countEl = $("#uploadProgressCount");
    const fillEl = $("#uploadProgressFill");

    if (textEl) textEl.textContent = text;
    if (countEl) countEl.textContent = countText;
    if (fillEl) {
      const clamped = Math.max(8, Math.min(100, percent));
      fillEl.style.width = `${clamped}%`;
    }
  }

  function updateActionStates() {
    const p = currentPage();
    const canEdit = !busy && Boolean(p);

    const syncBtn = $("#syncButton");
    const addPageBtn = $("#addPage");
    const clonePageBtn = $("#clonePage");
    const deletePageBtn = $("#deletePage");
    const allCopyBtn = $("#allCopy");
    const titleInput = $("#title");

    if (syncBtn) syncBtn.disabled = busy;
    if (addPageBtn) addPageBtn.disabled = busy || pages.length >= MAX_PAGES;
    if (clonePageBtn) clonePageBtn.disabled = busy || !p || pages.length >= MAX_PAGES;
    if (deletePageBtn) deletePageBtn.disabled = !canEdit;
    if (allCopyBtn) allCopyBtn.disabled = !p;
    if (titleInput) titleInput.disabled = !p;

    const imageInput = $("#imageFiles");
    const fileInput = $("#attachments");

    if (imageInput) imageInput.disabled = !canEdit;
    if (fileInput) fileInput.disabled = !canEdit;

    $("#imageFilesLabel")?.classList.toggle("disabled", !canEdit);
    $("#attachmentsLabel")?.classList.toggle("disabled", !canEdit);
  }

  function setBusy(value) {
    busy = value;
    updateActionStates();
  }

  function reportError(operation, error) {
    console.error(
      "[Tinywand Transfer] " + operation,
      error
    );

    say(
      operation + "に失敗しました。\n" +
      (error?.message || "原因不明のエラー"),
      true
    );
  }

  function formatExpiry(p) {
    if (!p) return "";

    const expiry = new Date(p.expires_at);
    const remaining = Math.max(
      0,
      Math.ceil((expiry.getTime() - Date.now()) / 86400000)
    );

    return (
      "このページの有効期限はあと" +
      remaining +
      "日です（" +
      expiry.toLocaleString("ja-JP") +
      "まで）"
    );
  }

  function nextMediaSortOrder() {
    const media = getMediaBlocks();
    if (!media.length) return 1;

    return Math.max(...media.map(b => Number(b.sort_order) || 0), 0) + 1;
  }

  async function flushSaves() {
    const tasks = [...pendingSaves.values()];
    if (tasks.length) await Promise.all(tasks);
  }

  function queueSave(key, operation) {
    const previous = pendingSaves.get(key) || Promise.resolve();

    const next = previous
      .catch(() => {})
      .then(operation);

    pendingSaves.set(key, next);

    next.finally(() => {
      if (pendingSaves.get(key) === next) {
        pendingSaves.delete(key);
      }
    }).catch(() => {});

    return next;
  }

  function icon(name, title, fn) {
    const b = document.createElement("button");

    b.type = "button";
    b.className = "iconbtn";
    b.title = title;
    b.setAttribute("aria-label", title);

    b.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      icons[name] +
      "</svg>";

    b.addEventListener("click", fn);

    return b;
  }

  function fit(ta) {
    if (ta.closest(".expanded")) return;

    ta.style.height = "auto";
    ta.style.height =
      Math.max(120, ta.scrollHeight + 3) + "px";
  }

  async function triggerDownload(block) {
    if (!block?.storage_path) return;

    try {
      say("ダウンロードしています...");

      const blob = await downloadStorageFile(block.storage_path);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");

      a.href = url;
      a.download = block.file_name || "download";
      document.body.append(a);
      a.click();
      a.remove();

      setTimeout(() => URL.revokeObjectURL(url), 60000);
      say("ダウンロードを開始しました。");
    } catch (error) {
      reportError("ダウンロード", error);
    }
  }

  async function loadPages(preferredPageId = null) {
    say("クラウドからページを読み込んでいます...");

    pages = await getPages();

    if (!pages.length) {
      const created = await createPage("無題のページ");
      await createTextBlock(created.id, "", 0);
      pages = [created];
    }

    if (preferredPageId && pages.some(p => p.id === preferredPageId)) {
      active = preferredPageId;
    } else {
      active = pages[0].id;
    }

    await Promise.all([
      loadBlocks(),
      refreshUsage()
    ]);
  }

  async function loadBlocks() {
    await flushSaves();

    const p = currentPage();

    blocks = p ? await getBlocks(p.id) : [];

    // 案1：ページを開いた時点で必ずテキスト欄が1つある状態にする
    if (p && !blocks.some(b => b.block_type === "text")) {
      const defaultText = await createTextBlock(p.id, "", 0);
      blocks.unshift(defaultText);
    }

    const imagePaths = blocks
      .filter(b => b.block_type === "image" && b.storage_path)
      .map(b => b.storage_path);

    signedUrlMap = imagePaths.length
      ? await getSignedUrls(imagePaths)
      : new Map();

    render();
  }

  async function switchPage(id) {
    if (busy || id === active) return;

    try {
      setBusy(true);
      say("ページを切り替えています...");

      await flushSaves();

      active = id;

      await loadBlocks();

      say("ページを切り替えました。");

    } catch (error) {
      reportError("ページ切り替え", error);
    } finally {
      setBusy(false);
    }
  }

  async function syncFromCloud() {
    if (busy) return;

    try {
      setBusy(true);
      say("最新データを取得しています...");

      await flushSaves();
      await loadPages(active);

      say("最新データを取得しました。");
    } catch (error) {
      reportError("最新取得", error);
    } finally {
      setBusy(false);
    }
  }

  async function moveMediaBlock(blockId, delta) {
    if (busy) return;

    const media = getMediaBlocks();
    const index = media.findIndex(b => b.id === blockId);
    const targetIndex = index + delta;

    if (index < 0 || targetIndex < 0 || targetIndex >= media.length) {
      return;
    }

    const reordered = [...media];
    [reordered[index], reordered[targetIndex]] = [
      reordered[targetIndex],
      reordered[index]
    ];

    const updates = reordered.map((item, idx) => ({
      id: item.id,
      sort_order: idx + 1
    }));

    try {
      setBusy(true);
      say("並び順を保存しています...");

      await updateBlockSortOrders(updates);

      const orderMap = new Map(updates.map(u => [u.id, u.sort_order]));
      blocks.forEach(b => {
        if (orderMap.has(b.id)) {
          b.sort_order = orderMap.get(b.id);
        }
      });

      render();
      say("並び順を更新しました。");
    } catch (error) {
      reportError("並び替え", error);
    } finally {
      setBusy(false);
    }
  }

  function createDeleteButton(confirmMessage, successMessage, block, clearTimerFn) {
    const del = document.createElement("button");
    del.type = "button";
    del.textContent = "×";
    del.title = "削除";
    del.setAttribute("aria-label", "削除");

    del.addEventListener("click", async () => {
      if (!confirm(confirmMessage)) return;

      try {
        setBusy(true);
        if (clearTimerFn) clearTimerFn();

        await flushSaves();
        await deleteBlock(block);

        blocks = blocks.filter(b => b.id !== block.id);
        if (block.storage_path) {
          signedUrlMap.delete(block.storage_path);
          await refreshUsage();
        }

        render();
        say(successMessage);

      } catch (error) {
        reportError("削除", error);
      } finally {
        setBusy(false);
      }
    });

    return del;
  }

  function renderTextBlock(block, index, totalTextBlocks, box, head, actions) {
    box.classList.add("block-text");

    const label = document.createElement("b");
    label.textContent = totalTextBlocks > 1
      ? `テキスト ${index + 1}`
      : "テキスト";

    const ta = document.createElement("textarea");
    ta.value = block.content || "";
    ta.spellcheck = false;
    ta.placeholder = "ここにテキストを入力・貼り付け（画像はそのまま Ctrl+V またはドラッグ＆ドロップで追加できます）";
    ta.setAttribute(
      "aria-label",
      "テキスト欄 " + (index + 1)
    );

    let timer = null;
    let start = 0;
    let end = 0;

    const remember = () => {
      start = ta.selectionStart;
      end = ta.selectionEnd;
    };

    ["focus", "click", "keyup", "select"].forEach(evt => {
      ta.addEventListener(evt, remember);
    });

    async function saveText() {
      const value = ta.value;

      say("保存中...");

      try {
        await queueSave(block.id, () =>
          updateTextBlock(block.id, value)
        );

        block.content = value;

        say("クラウドに保存しました。");

      } catch (error) {
        reportError("テキスト保存", error);
      }
    }

    ta.addEventListener("input", () => {
      block.content = ta.value;
      remember();
      fit(ta);

      clearTimeout(timer);

      timer = setTimeout(saveText, 1000);
    });

    ta.addEventListener("blur", () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
        saveText();
      }
    });

    actions.append(
      icon("copy", "この欄をコピー", async () => {
        try {
          await navigator.clipboard.writeText(ta.value);
          say("この欄をコピーしました。");
        } catch (error) {
          reportError("コピー", error);
        }
      })
    );

    actions.append(
      icon("paste", "カーソル位置に貼り付け", async () => {
        try {
          const text = await navigator.clipboard.readText();

          const a = Math.min(start, ta.value.length);
          const b = Math.min(end, ta.value.length);

          ta.value =
            ta.value.slice(0, a) +
            text +
            ta.value.slice(b);

          ta.focus();
          ta.setSelectionRange(
            a + text.length,
            a + text.length
          );

          remember();
          fit(ta);

          block.content = ta.value;

          clearTimeout(timer);
          timer = setTimeout(saveText, 1000);

        } catch (error) {
          reportError("貼り付け", error);
        }
      })
    );

    const setExpanded = (expanded) => {
      box.classList.toggle("expanded", expanded);

      document.body.classList.toggle(
        "expanding",
        expanded
      );

      full.title = expanded
        ? "全画面を終了"
        : "全画面表示";

      full.setAttribute("aria-label", full.title);

      if (!expanded) fit(ta);

      ta.focus();
    };

    const full = icon("full", "全画面表示", () => {
      setExpanded(!box.classList.contains("expanded"));
    });

    actions.append(full);

    ta.addEventListener("keydown", e => {
      if (
        e.key === "Escape" &&
        box.classList.contains("expanded")
      ) {
        setExpanded(false);
      }
    });

    if (totalTextBlocks > 1) {
      actions.append(
        createDeleteButton(
          "このテキスト欄を削除しますか？",
          "テキスト欄を削除しました。",
          block,
          () => clearTimeout(timer)
        )
      );
    } else {
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.textContent = "クリア";
      clearBtn.title = "テキストを空にする";
      clearBtn.addEventListener("click", () => {
        if (!ta.value) return;
        if (!confirm("テキスト欄の内容をクリアしますか？")) return;

        clearTimeout(timer);
        timer = null;
        ta.value = "";
        block.content = "";
        fit(ta);
        saveText();
      });
      actions.append(clearBtn);
    }

    head.append(label, actions);
    box.append(head, ta);

    requestAnimationFrame(() => fit(ta));
  }

  function appendReorderButtons(actions, block, mediaIndex, mediaTotal) {
    const up = document.createElement("button");
    up.type = "button";
    up.textContent = "↑";
    up.title = "上へ移動";
    up.setAttribute("aria-label", "上へ移動");
    up.disabled = busy || mediaIndex === 0;
    up.addEventListener("click", () => moveMediaBlock(block.id, -1));

    const down = document.createElement("button");
    down.type = "button";
    down.textContent = "↓";
    down.title = "下へ移動";
    down.setAttribute("aria-label", "下へ移動");
    down.disabled = busy || mediaIndex >= mediaTotal - 1;
    down.addEventListener("click", () => moveMediaBlock(block.id, 1));

    actions.append(up, down);
  }

  function renderImageBlock(block, mediaIndex, mediaTotal, box, head, actions) {
    box.classList.add("block-image");

    const label = document.createElement("b");
    label.textContent = "画像";

    const signedUrl = block.storage_path
      ? signedUrlMap.get(block.storage_path)
      : null;

    if (signedUrl) {
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.textContent = "拡大表示";
      openBtn.addEventListener("click", () => {
        window.open(signedUrl, "_blank", "noopener,noreferrer");
      });
      actions.append(openBtn);
    }

    const dlBtn = document.createElement("button");
    dlBtn.type = "button";
    dlBtn.textContent = "ダウンロード";
    dlBtn.addEventListener("click", () => triggerDownload(block));
    actions.append(dlBtn);

    appendReorderButtons(actions, block, mediaIndex, mediaTotal);

    actions.append(
      createDeleteButton(
        "この画像を削除しますか？",
        "画像を削除しました。",
        block
      )
    );

    head.append(label, actions);

    const card = document.createElement("div");
    card.className = "image-card";

    if (signedUrl) {
      const img = document.createElement("img");
      img.src = signedUrl;
      img.alt = block.file_name || "画像";
      img.loading = "lazy";
      card.append(img);
    } else {
      const fallback = document.createElement("p");
      fallback.textContent = "画像を読み込めませんでした。";
      card.append(fallback);
    }

    const meta = document.createElement("div");
    meta.className = "image-meta";

    const name = document.createElement("strong");
    name.textContent = block.file_name || "画像";

    const size = document.createElement("small");
    size.textContent = formatBytes(block.file_size);

    meta.append(name, size);
    card.append(meta);

    box.append(head, card);
  }

  function renderFileBlock(block, mediaIndex, mediaTotal, box, head, actions) {
    box.classList.add("block-file");

    const label = document.createElement("b");
    label.textContent = "ファイル";

    appendReorderButtons(actions, block, mediaIndex, mediaTotal);

    actions.append(
      createDeleteButton(
        "このファイルを削除しますか？",
        "ファイルを削除しました。",
        block
      )
    );

    head.append(label, actions);

    const item = document.createElement("div");
    item.className = "fileitem";

    const name = document.createElement("strong");
    name.textContent = block.file_name || "ファイル";

    const size = document.createElement("small");
    size.textContent = formatBytes(block.file_size);

    const download = document.createElement("button");
    download.type = "button";
    download.textContent = "ダウンロード";
    download.addEventListener("click", () => triggerDownload(block));

    item.append(name, size, download);
    box.append(head, item);
  }

  function renderPageTabs() {
    const nav = $("#pages");
    nav.replaceChildren();

    pages.forEach((item, index) => {
      const title = item.title || "無題のページ";
      const b = document.createElement("button");

      b.type = "button";
      b.textContent = `${index + 1}. ${title}`;
      b.title = `${index + 1}. ${title}`;
      b.className = item.id === active ? "active" : "";
      b.setAttribute("aria-label", `ページ${index + 1}: ${title}`);

      b.addEventListener("click", () => switchPage(item.id));

      nav.append(b);
    });
  }

  function render() {
    document.body.classList.remove("expanding");

    const p = currentPage();

    $("#count").textContent = `${pages.length}/${MAX_PAGES}ページ`;
    $("#title").value = p?.title || "";
    $("#expiry").textContent = formatExpiry(p);

    updateUsageDisplay();
    updateActionStates();
    renderPageTabs();

    const host = $("#blocks");
    host.replaceChildren();

    if (!p) return;

    const textBlocks = getTextBlocks();
    const mediaBlocks = getMediaBlocks();

    textBlocks.forEach((block, index) => {
      const box = document.createElement("article");
      box.className = "block";

      const head = document.createElement("div");
      head.className = "blockhead";

      const actions = document.createElement("div");

      renderTextBlock(block, index, textBlocks.length, box, head, actions);
      host.append(box);
    });

    mediaBlocks.forEach((block, mediaIndex) => {
      const box = document.createElement("article");
      box.className = "block";

      const head = document.createElement("div");
      head.className = "blockhead";

      const actions = document.createElement("div");

      if (block.block_type === "image") {
        renderImageBlock(block, mediaIndex, mediaBlocks.length, box, head, actions);
      } else {
        renderFileBlock(block, mediaIndex, mediaBlocks.length, box, head, actions);
      }

      host.append(box);
    });
  }

  function isAllowedImage(file) {
    return (
      ALLOWED_IMAGE_EXT.test(file.name) ||
      ALLOWED_IMAGE_MIME.has(file.type)
    );
  }

  function isAllowedAttachment(file) {
    return (
      ALLOWED_FILE_EXT.test(file.name) ||
      ALLOWED_IMAGE_MIME.has(file.type)
    );
  }

  function isPreviewableImage(file) {
    if (/\.(heic|heif)$/i.test(file.name)) return false;

    return (
      PREVIEWABLE_IMAGE_EXT.test(file.name) ||
      PREVIEWABLE_IMAGE_MIME.has(file.type)
    );
  }

  function normalizePastedFile(file) {
    if (file.name && file.name !== "image.png" && file.name !== "blob") {
      return file;
    }

    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp =
      now.getFullYear() +
      pad(now.getMonth() + 1) +
      pad(now.getDate()) +
      "-" +
      pad(now.getHours()) +
      pad(now.getMinutes()) +
      pad(now.getSeconds());

    const extMap = {
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/webp": "webp",
      "image/gif": "gif",
      "image/heic": "heic",
      "image/heif": "heif"
    };

    const ext = extMap[file.type] || "png";
    return new File([file], `screenshot-${stamp}.${ext}`, {
      type: file.type || "image/png"
    });
  }

  async function handleFileUpload(files, mode) {
    const p = currentPage();

    if (!p || busy || !files.length) return;

    let uploadedCount = 0;
    const errors = [];

    try {
      setBusy(true);
      await flushSaves();
      await refreshUsage();

      for (let i = 0; i < files.length; i++) {
        const file = files[i];

        if (mode === "image" && !isAllowedImage(file)) {
          errors.push(
            `${file.name}: 画像は PNG・JPEG・WebP・GIF・HEIC に対応しています`
          );
          continue;
        }

        if ((mode === "file" || mode === "any") && !isAllowedAttachment(file)) {
          errors.push(
            `${file.name}: 対応していないファイル形式です（PDF・ZIP・TXT・HTML・CSS・JS・Word・Excel・PowerPoint・画像）`
          );
          continue;
        }

        if (usedBytes + file.size > MAX_STORAGE_BYTES) {
          const remain = Math.max(0, MAX_STORAGE_BYTES - usedBytes);
          errors.push(
            `${file.name}: 容量上限（30MB）を超えます（残り ${formatBytes(remain)}）`
          );
          continue;
        }

        const blockType = isPreviewableImage(file) ? "image" : "file";
        const progressPercent = Math.round(((i + 0.35) / files.length) * 100);

        setUploadProgress(
          true,
          `アップロード中: ${file.name} (${formatBytes(file.size)})`,
          `${i + 1} / ${files.length}`,
          progressPercent
        );
        say(
          `アップロード中... (${i + 1}/${files.length}) ${file.name}`
        );

        try {
          const created = await uploadFileBlock(
            p.id,
            file,
            blockType,
            nextMediaSortOrder()
          );

          blocks.push(created);
          usedBytes += Number(created.file_size) || file.size;
          uploadedCount++;
          updateUsageDisplay();

          if (created.block_type === "image" && created.storage_path) {
            const urls = await getSignedUrls([created.storage_path]);
            const url = urls.get(created.storage_path);
            if (url) {
              signedUrlMap.set(created.storage_path, url);
            }
          }

          setUploadProgress(
            true,
            `完了: ${file.name}`,
            `${i + 1} / ${files.length}`,
            Math.round(((i + 1) / files.length) * 100)
          );
        } catch (error) {
          errors.push(
            `${file.name}: ${error?.message || "アップロード失敗"}`
          );
        }
      }

      await refreshUsage();
      render();

      if (errors.length && uploadedCount > 0) {
        say(
          `${uploadedCount}件アップロードしました（一部失敗: ${errors[0]}）`,
          true
        );
      } else if (errors.length) {
        say(errors.join(" / "), true);
      } else if (uploadedCount > 0) {
        say(`${uploadedCount}件をクラウドにアップロードしました。`);
      }

    } catch (error) {
      reportError("アップロード", error);
    } finally {
      setUploadProgress(false);
      setBusy(false);
    }
  }

  // ドラッグ＆ドロップ対応
  const workspaceEl = $("#workspace");

  if (workspaceEl) {
    workspaceEl.addEventListener("dragenter", e => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      dragDepth++;
      workspaceEl.classList.add("drag-over");
    });

    workspaceEl.addEventListener("dragover", e => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    });

    workspaceEl.addEventListener("dragleave", e => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        workspaceEl.classList.remove("drag-over");
      }
    });

    workspaceEl.addEventListener("drop", async e => {
      dragDepth = 0;
      workspaceEl.classList.remove("drag-over");

      const files = [...(e.dataTransfer?.files || [])];
      if (!files.length) return;

      e.preventDefault();
      await handleFileUpload(files, "any");
    });
  }

  // Ctrl+V によるスクショ・画像・ファイル貼り付け対応
  document.addEventListener("paste", async e => {
    const items = [...(e.clipboardData?.items || [])];
    const files = items
      .filter(item => item.kind === "file")
      .map(item => item.getAsFile())
      .filter(Boolean)
      .map(normalizePastedFile);

    if (!files.length) return;

    e.preventDefault();
    await handleFileUpload(files, "any");
  });

  $("#imageFiles").addEventListener("change", async e => {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    await handleFileUpload(files, "image");
  });

  $("#attachments").addEventListener("change", async e => {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    await handleFileUpload(files, "file");
  });

  $("#syncButton").addEventListener("click", syncFromCloud);

  $("#addPage").addEventListener("click", async () => {
    if (busy || pages.length >= MAX_PAGES) return;

    try {
      setBusy(true);
      await flushSaves();

      const p = await createPage("無題のページ");
      const textBlock = await createTextBlock(p.id, "", 0);

      pages.push(p);
      active = p.id;
      blocks = [textBlock];
      signedUrlMap = new Map();

      render();
      say("ページを作成しました。");

      document.querySelector("#blocks textarea")?.focus();

    } catch (error) {
      reportError("ページ作成", error);
    } finally {
      setBusy(false);
    }
  });

  $("#clonePage").addEventListener("click", async () => {
    if (busy || pages.length >= MAX_PAGES) return;

    try {
      setBusy(true);
      await flushSaves();

      const source = currentPage();
      const sourceBlocks = [...blocks];
      const textBlocks = sourceBlocks.filter(
        b => b.block_type === "text"
      );

      const created = await createPage(
        source.title + "（コピー）"
      );

      const newBlocks = [];

      if (textBlocks.length) {
        for (let i = 0; i < textBlocks.length; i++) {
          const b = textBlocks[i];
          const copied = await createTextBlock(
            created.id,
            b.content || "",
            i
          );
          newBlocks.push(copied);
        }
      } else {
        const emptyText = await createTextBlock(created.id, "", 0);
        newBlocks.push(emptyText);
      }

      pages.push(created);
      active = created.id;
      blocks = newBlocks;
      signedUrlMap = new Map();

      render();

      if (sourceBlocks.length > textBlocks.length) {
        say(
          "ページを複製しました（テキストのみ複製・画像やファイルは容量節約のため対象外）。"
        );
      } else {
        say("ページを複製しました。");
      }

    } catch (error) {
      reportError("ページ複製", error);
    } finally {
      setBusy(false);
    }
  });

  $("#deletePage").addEventListener("click", async () => {
    const p = currentPage();

    if (!p || busy) return;

    if (!confirm("このページと含まれる画像・ファイルを削除します。よろしいですか？")) {
      return;
    }

    try {
      setBusy(true);
      await flushSaves();

      await deletePage(p.id);

      pages = pages.filter(x => x.id !== p.id);
      active = pages[0]?.id || null;

      await refreshUsage();

      if (active) {
        await loadBlocks();
      } else {
        blocks = [];
        signedUrlMap = new Map();
        render();
      }

      say("ページを削除しました。");

    } catch (error) {
      reportError("ページ削除", error);
    } finally {
      setBusy(false);
    }
  });

  $("#title").addEventListener("change", async e => {
    const p = currentPage();

    if (!p) return;

    const title = e.target.value.trim() || "無題のページ";

    try {
      await renamePage(p.id, title);

      p.title = title;
      e.target.value = title;
      renderPageTabs();

      say("ページ名を保存しました。");

    } catch (error) {
      reportError("ページ名保存", error);
    }
  });

  $("#allCopy").addEventListener("click", async () => {
    try {
      const text = blocks
        .filter(b => b.block_type === "text")
        .map(b => b.content || "")
        .join("\n\n");

      await navigator.clipboard.writeText(text);

      say("ページのテキストをコピーしました。");

    } catch (error) {
      reportError("コピー", error);
    }
  });

  // 初期化
  try {
    await loadPages();
    say("クラウドとの接続が完了しました。");
  } catch (error) {
    reportError("初期化", error);
  }

})();
