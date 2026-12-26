import { supabase } from "./supabase-client.js?v=20261226a";

export const STORAGE_BUCKET = "transfer-files";
export const MAX_STORAGE_BYTES = 30 * 1024 * 1024; // 30MB
export const MAX_PAGES = 5;

// ======================================
// 共通エラー処理
// ======================================

function checkError(error, operation) {
  if (error) {
    console.error(
      `[Tinywand Transfer] ${operation}`,
      error
    );

    throw new Error(
      `${operation}に失敗しました: ${error.message}`
    );
  }
}

function generateId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function getSafeExtension(fileName = "") {
  const match = /\.([a-zA-Z0-9]{1,10})$/.exec(fileName.trim());
  return match ? match[1].toLowerCase() : "bin";
}

async function removeStoragePaths(paths) {
  const uniquePaths = [...new Set((paths || []).filter(Boolean))];

  for (let i = 0; i < uniquePaths.length; i += 100) {
    const chunk = uniquePaths.slice(i, i + 100);
    const { error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .remove(chunk);

    checkError(error, "ストレージファイル削除");
  }
}

// ======================================
// ログインユーザー取得
// ======================================

export async function getCurrentUser() {

  const { data, error } =
    await supabase.auth.getUser();

  checkError(error, "ユーザー認証");

  if (!data?.user) {
    throw new Error("ログインが必要です");
  }

  return data.user;
}

// ======================================
// 使用容量取得（バイト）
// ======================================

export async function getStorageUsage() {

  const { data, error } =
    await supabase.rpc("get_my_storage_usage");

  checkError(error, "使用容量取得");

  return Number(data || 0);
}

// ======================================
// ページ一覧取得
// ======================================

export async function getPages() {

  const user = await getCurrentUser();

  const { data, error } = await supabase
    .from("transfer_pages")
    .select("*")
    .eq("user_id", user.id)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: true });

  checkError(error, "ページ一覧取得");

  return data;
}

// ======================================
// ページ作成
// ======================================

export async function createPage(title = "無題のページ") {

  const user = await getCurrentUser();

  const { data, error } = await supabase
    .from("transfer_pages")
    .insert({
      user_id: user.id,
      title
    })
    .select()
    .single();

  checkError(error, "ページ作成");

  return data;
}

// ======================================
// ページ名変更
// ======================================

export async function renamePage(pageId, title) {

  const { data, error } = await supabase
    .from("transfer_pages")
    .update({ title })
    .eq("id", pageId)
    .select()
    .single();

  checkError(error, "ページ名変更");

  return data;
}

// ======================================
// ブロック一覧取得
// ======================================

export async function getBlocks(pageId) {

  const { data, error } = await supabase
    .from("transfer_blocks")
    .select("*")
    .eq("page_id", pageId)
    .order("sort_order", { ascending: true });

  checkError(error, "ブロック取得");

  return data;
}

// ======================================
// テキスト追加
// ======================================

export async function createTextBlock(
  pageId,
  content = "",
  sortOrder = 0
) {

  const { data, error } = await supabase
    .from("transfer_blocks")
    .insert({
      page_id: pageId,
      block_type: "text",
      content,
      sort_order: sortOrder
    })
    .select()
    .single();

  checkError(error, "テキスト追加");

  return data;
}

// ======================================
// テキスト更新
// ======================================

export async function updateTextBlock(
  blockId,
  content
) {

  const { data, error } = await supabase
    .from("transfer_blocks")
    .update({ content })
    .eq("id", blockId)
    .select()
    .single();

  checkError(error, "テキスト更新");

  return data;
}

// ======================================
// 画像・ファイルアップロード
// ======================================

export async function uploadFileBlock(
  pageId,
  file,
  blockType,
  sortOrder = 0
) {

  const user = await getCurrentUser();

  if (file.size > MAX_STORAGE_BYTES) {
    throw new Error(
      "ファイルサイズが上限（30MB）を超えています"
    );
  }

  const usedBytes = await getStorageUsage();

  if (usedBytes + file.size > MAX_STORAGE_BYTES) {
    throw new Error(
      "1アカウントの保存容量上限（30MB）を超えるためアップロードできません"
    );
  }

  const ext = getSafeExtension(file.name);
  const storagePath = `${user.id}/${pageId}/${generateId()}.${ext}`;
  const mimeType = file.type || "application/octet-stream";

  const { error: uploadError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(storagePath, file, {
      contentType: mimeType,
      upsert: false
    });

  checkError(uploadError, "ファイルアップロード");

  const { data, error: insertError } = await supabase
    .from("transfer_blocks")
    .insert({
      page_id: pageId,
      block_type: blockType,
      content: "",
      storage_path: storagePath,
      file_name: file.name,
      file_size: file.size,
      mime_type: mimeType,
      sort_order: sortOrder
    })
    .select()
    .single();

  if (insertError) {
    try {
      await supabase.storage
        .from(STORAGE_BUCKET)
        .remove([storagePath]);
    } catch (cleanupError) {
      console.error(
        "[Tinywand Transfer] アップロード巻き戻し失敗",
        cleanupError
      );
    }

    checkError(insertError, "ファイル情報の保存");
  }

  return data;
}

// ======================================
// 署名付きURL一括取得（画像プレビュー用）
// ======================================

export async function getSignedUrls(
  storagePaths,
  expiresIn = 3600
) {

  const uniquePaths = [
    ...new Set((storagePaths || []).filter(Boolean))
  ];

  const urlMap = new Map();

  if (!uniquePaths.length) {
    return urlMap;
  }

  const { data, error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .createSignedUrls(uniquePaths, expiresIn);

  checkError(error, "プレビューURL取得");

  (data || []).forEach(item => {
    if (item?.path && item?.signedUrl) {
      urlMap.set(item.path, item.signedUrl);
    }
  });

  return urlMap;
}

// ======================================
// ストレージからファイルダウンロード
// ======================================

export async function downloadStorageFile(storagePath) {

  const { data, error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .download(storagePath);

  checkError(error, "ファイルダウンロード");

  return data;
}

// ======================================
// ブロック削除（Storage実ファイルも連動削除）
// ======================================

export async function deleteBlock(block) {

  if (block?.storage_path) {
    await removeStoragePaths([block.storage_path]);
  }

  return deleteTextBlock(block.id);
}

// ======================================
// テキスト削除
// ======================================

export async function deleteTextBlock(blockId) {

  const { data, error } = await supabase
    .from("transfer_blocks")
    .delete()
    .eq("id", blockId)
    .select("id");

  checkError(error, "ブロック削除");

  if (!data?.length) {
    throw new Error(
      "削除対象が見つからないか、削除権限がありません"
    );
  }

  return true;
}

// ======================================
// ページ削除（紐づくStorageファイルも削除）
// ======================================

export async function deletePage(pageId) {

  const { data: fileBlocks, error: fetchError } = await supabase
    .from("transfer_blocks")
    .select("storage_path")
    .eq("page_id", pageId)
    .not("storage_path", "is", null);

  checkError(fetchError, "ページ内ファイル確認");

  const paths = (fileBlocks || [])
    .map(b => b.storage_path)
    .filter(Boolean);

  if (paths.length) {
    await removeStoragePaths(paths);
  }

  const { error: blocksDeleteError } = await supabase
    .from("transfer_blocks")
    .delete()
    .eq("page_id", pageId);

  checkError(blocksDeleteError, "ページ内ブロック削除");

  const { data, error } = await supabase
    .from("transfer_pages")
    .delete()
    .eq("id", pageId)
    .select("id");

  checkError(error, "ページ削除");

  if (!data?.length) {
    throw new Error(
      "削除対象が見つからないか、削除権限がありません"
    );
  }

  return true;
}

// ======================================
// ブロック並び順の一括更新
// ======================================

export async function updateBlockSortOrders(updates) {

  if (!updates?.length) return true;

  await Promise.all(
    updates.map(async ({ id, sort_order }) => {
      const { error } = await supabase
        .from("transfer_blocks")
        .update({ sort_order })
        .eq("id", id);

      checkError(error, "並び順の保存");
    })
  );

  return true;
}
