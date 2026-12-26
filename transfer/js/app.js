(async () => {
  "use strict";

  const {
    getPages,
    createPage,
    renamePage,
    getBlocks,
    createTextBlock,
    updateTextBlock,
    deleteTextBlock,
    deletePage
  } = await import("./transfer-api.js");

  const $ = (s) => document.querySelector(s);

  const MAX = 5;

  let pages = [];
  let active = null;
  let blocks = [];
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

  function setBusy(value) {
    busy = value;

    [
      "addPage",
      "clonePage",
      "deletePage",
      "addText"
    ].forEach(id => {
      const el = $("#" + id);
      if (el) el.disabled = value;
    });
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

  async function loadPages() {
    say("クラウドからページを読み込んでいます...");

    pages = await getPages();

    if (!pages.length) {
      const created = await createPage("無題のページ");
      pages = [created];
    }

    active = pages[0].id;

    await loadBlocks();
  }

  async function loadBlocks() {
    await flushSaves();

    const p = currentPage();

    blocks = p ? await getBlocks(p.id) : [];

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

  function render() {
    document.body.classList.remove("expanding");

    const p = currentPage();

    $("#count").textContent = pages.length + "/5ページ";

    $("#title").value = p?.title || "";
    $("#title").disabled = !p;

    $("#expiry").textContent = formatExpiry(p);

    $("#addPage").disabled = busy || pages.length >= MAX;
    $("#clonePage").disabled = busy || !p || pages.length >= MAX;
    $("#deletePage").disabled = busy || !p;
    $("#addText").disabled = busy || !p;
    $("#allCopy").disabled = !p;

    // ファイルのクラウド保存は次のSTEPで実装
    $("#imageFiles").disabled = true;
    $("#attachments").disabled = true;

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

      const label = document.createElement("b");
      label.textContent = "テキスト";

      const actions = document.createElement("div");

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

      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "×";

      del.addEventListener("click", async () => {
        if (!confirm("このテキスト欄を削除しますか？")) return;

        try {
          setBusy(true);
          clearTimeout(timer);

          await flushSaves();
          await deleteTextBlock(block.id);

          blocks = blocks.filter(b => b.id !== block.id);

          render();
          say("テキスト欄を削除しました。");

        } catch (error) {
          reportError("テキスト削除", error);
        } finally {
          setBusy(false);
        }
      });

      actions.append(del);

      head.append(label, actions);
      box.append(head, ta);
      host.append(box);

      requestAnimationFrame(() => fit(ta));
    });
  }

  $("#addPage").addEventListener("click", async () => {
    if (busy || pages.length >= MAX) return;

    try {
      setBusy(true);
      await flushSaves();

      const p = await createPage("無題のページ");

      pages.push(p);
      active = p.id;
      blocks = [];

      render();
      say("ページを作成しました。");

    } catch (error) {
      reportError("ページ作成", error);
    } finally {
      setBusy(false);
    }
  });

  $("#clonePage").addEventListener("click", async () => {
    if (busy || pages.length >= MAX) return;

    try {
      setBusy(true);
      await flushSaves();

      const source = currentPage();
      const sourceBlocks = [...blocks];

      const created = await createPage(
        source.title + "（コピー）"
      );

      const newBlocks = [];

      for (let i = 0; i < sourceBlocks.length; i++) {
        const b = sourceBlocks[i];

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

      render();
      say("ページを複製しました。");

    } catch (error) {
      reportError("ページ複製", error);
    } finally {
      setBusy(false);
    }
  });

  $("#deletePage").addEventListener("click", async () => {
    const p = currentPage();

    if (!p || busy) return;

    if (!confirm("このページを削除します。よろしいですか？")) {
      return;
    }

    try {
      setBusy(true);
      await flushSaves();

      // 現段階ではテキストのみを削除対象とする
      for (const b of blocks) {
        await deleteTextBlock(b.id);
      }

      await deletePage(p.id);

      pages = pages.filter(x => x.id !== p.id);
      active = pages[0]?.id || null;

      if (active) {
        await loadBlocks();
      } else {
        blocks = [];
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
        blocks.length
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
