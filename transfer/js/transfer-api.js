import { supabase } from "./supabase-client.js";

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
// テキスト一覧取得
// ======================================

export async function getBlocks(pageId) {

  const { data, error } = await supabase
    .from("transfer_blocks")
    .select("*")
    .eq("page_id", pageId)
    .order("sort_order", { ascending: true });

  checkError(error, "テキスト取得");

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
// テキスト削除
// ======================================

export async function deleteTextBlock(blockId) {

  const { data, error } = await supabase
    .from("transfer_blocks")
    .delete()
    .eq("id", blockId)
    .select("id");

  checkError(error, "テキスト削除");

  if (!data?.length) {
    throw new Error(
      "削除対象が見つからないか、削除権限がありません"
    );
  }

  return true;
}

// ======================================
// ページ削除
// ======================================

export async function deletePage(pageId) {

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
