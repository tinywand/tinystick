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
    deletePage
  } = await import("./transfer-api.js");

  const $ = (s) => document.querySelector(s);

  const ALLOWED_IMAGE_EXT = /\.(png|jpe?g|webp)$/i;
  const ALLOWED_IMAGE_MIME = new Set([
    "image/png",
    "image/jpeg",
    "image/webp"
  ]);
  const ALLOWED_FILE_EXT =
    /\.(pdf|zip|txt|html|css|js|docx?|xlsx?|pptx?|png)$/i;

  let pages = [];
  let active = null;
  let blocks = [];
  let usedBytes = 0;
  let signedUrlMap = new Map();
  let busy = false;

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
    el.style.color = error ? "#b91c1c" : "";
  }

  function currentPage() {
    return pages.find(p => p.id === active);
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

  function updateActionStates() {
    const p = currentPage();
    const canEdit = !busy && Boolean(p);

    $("#addPage").disabled = busy || pages.length >= MAX_PAGES;
    $("#clonePage").disabled = busy || !p || pages.length >= MAX_PAGES;
    $("#deletePage").disabled = !canEdit;
    $("#addText").disabled = !canEdit;
    $("#allCopy").disabled = !p;
    $("#title").disabled = !p;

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

  function nextSortOrder() {
    if (!blocks.length) return 0;

    return Math.max(...blocks.map(b => Number(b.sort_order) || 0)) + 1;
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
      Math.max(110, ta.scrollHeight + 3) + "px";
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

  async function loadPages() {
    say("クラウドからページを読み込んでいます...");

    pages = await getPages();

    if (!pages.length) {
      const created = await createPage("無題のページ");
      pages = [created];
    }

    active = pages[0].id;

    await Promise.all([
      loadBlocks(),
      refreshUsage()
    ]);
  }

  async function loadBlocks() {
    await flushSaves();

    const p = currentPage();

    blocks = p ? await getBlocks(p.id) : [];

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

  function renderTextBlock(block, index, box, head, actions) {
    const label = document.createElement("b");
    label.textContent = "テキスト";

    const ta = document.createElement("textarea");
    ta.value = block.content || "";
    ta.spellcheck = false;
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

    const full = icon("full", "全画面表示", () => {
      const expanded = box.classList.toggle("expanded");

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
    });

    actions.append(full);

    ta.addEventListener("keydown", e => {
      if (
        e.key === "Escape" &&
        box.classList.contains("expanded")
      ) {
        box.classList.remove("expanded");
        document.body.classList.remove("expanding");
        fit(ta);
      }
    });

    actions.append(
      createDeleteButton(
        "このテキスト欄を削除しますか？",
        "テキスト欄を削除しました。",
        block,
        () => clearTimeout(timer)
      )
    );

    head.append(label, actions);
    box.append(head, ta);

    requestAnimationFrame(() => fit(ta));
  }

  function renderImageBlock(block, box, head, actions) {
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

  function renderFileBlock(block, box, head, actions) {
    const label = document.createElement("b");
    label.textContent = "ファイル";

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

  function render() {
    document.body.classList.remove("expanding");

    const p = currentPage();

    $("#count").textContent = `${pages.length}/${MAX_PAGES}ページ`;
    $("#title").value = p?.title || "";
    $("#expiry").textContent = formatExpiry(p);

    updateUsageDisplay();
    updateActionStates();

    const nav = $("#pages");
    nav.replaceChildren();

    pages.forEach((item, index) => {
      const b = document.createElement("button");

      b.type = "button";
      b.textContent = index + 1;
      b.className = item.id === active ? "active" : "";
      b.setAttribute("aria-label", "ページ" + (index + 1));

      b.addEventListener("click", () => switchPage(item.id));

      nav.append(b);
    });

    const host = $("#blocks");
    host.replaceChildren();

    if (!p) return;

    blocks.forEach((block, index) => {
      const box = document.createElement("article");
      box.className = "block";

      const head = document.createElement("div");
      head.className = "blockhead";

      const actions = document.createElement("div");

      if (block.block_type === "image") {
        renderImageBlock(block, box, head, actions);
      } else if (block.block_type === "file") {
        renderFileBlock(block, box, head, actions);
      } else {
        renderTextBlock(block, index, box, head, actions);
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
    return ALLOWED_FILE_EXT.test(file.name);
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
            `${file.name}: 画像は PNG・JPEG・WebP に対応しています`
          );
          continue;
        }

        if (mode === "file" && !isAllowedAttachment(file)) {
          errors.push(
            `${file.name}: 対応していないファイル形式です（PDF・ZIP・TXT・HTML・CSS・JS・Word・Excel・PowerPoint・PNG）`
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

        const blockType =
          mode === "image" || /\.png$/i.test(file.name)
            ? "image"
            : "file";

        say(
          `アップロード中... (${i + 1}/${files.length}) ${file.name}`
        );

        try {
          const created = await uploadFileBlock(
            p.id,
            file,
            blockType,
            nextSortOrder()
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
      setBusy(false);
    }
  }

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

  $("#addPage").addEventListener("click", async () => {
    if (busy || pages.length >= MAX_PAGES) return;

    try {
      setBusy(true);
      await flushSaves();

      const p = await createPage("無題のページ");

      pages.push(p);
      active = p.id;
      blocks = [];
      signedUrlMap = new Map();

      render();
      say("ページを作成しました。");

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

      for (let i = 0; i < textBlocks.length; i++) {
        const b = textBlocks[i];

        const copied = await createTextBlock(
          created.id,
          b.content || "",
          i
        );

        newBlocks.push(copied);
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

  $("#addText").addEventListener("click", async () => {
    const p = currentPage();

    if (!p || busy) return;

    try {
      setBusy(true);

      const created = await createTextBlock(
        p.id,
        "",
        nextSortOrder()
      );

      blocks.push(created);

      render();

      const textareas = [
        ...document.querySelectorAll("#blocks textarea")
      ];

      textareas.at(-1)?.focus();

      say("テキスト欄を追加しました。");

    } catch (error) {
      reportError("テキスト追加", error);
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

      say("ページ内のテキストを一括コピーしました。");

    } catch (error) {
      reportError("一括コピー", error);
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
