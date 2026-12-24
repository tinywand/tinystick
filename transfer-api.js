import { supabase } from "./supabase-client.js";

// =====================================
// 自分のページ一覧を取得
// =====================================

export async function getPages() {

  const { data, error } = await supabase
    .from("transfer_pages")
    .select("*")
    .gt("expires_at", new Date().toISOString())
    .order("created_at", {
      ascending: true
    });

  if (error) {
    throw error;
  }

  return data;
}

// =====================================
// 新しいページを作成
// =====================================

export async function createPage(title) {

  const { data: authData, error: authError } =
    await supabase.auth.getUser();

  if (authError || !authData.user) {
    throw new Error("ログインが必要です");
  }

  const { data, error } = await supabase
    .from("transfer_pages")
    .insert({
      user_id: authData.user.id,
      title: title || "無題のページ"
    })
    .select()
    .single();

  if (error) {
    throw error;
  }

  return data;
}

// =====================================
// ページ名を変更
// =====================================

export async function renamePage(
  pageId,
  title
) {

  const { error } = await supabase
    .from("transfer_pages")
    .update({
      title
    })
    .eq("id", pageId);

  if (error) {
    throw error;
  }
}

// =====================================
// ページを削除
// =====================================

export async function deletePage(pageId) {

  const { error } = await supabase
    .from("transfer_pages")
    .delete()
    .eq("id", pageId);

  if (error) {
    throw error;
  }
}

// =====================================
// テキストブロックを取得
// =====================================

export async function getBlocks(pageId) {

  const { data, error } = await supabase
    .from("transfer_blocks")
    .select("*")
    .eq("page_id", pageId)
    .order("sort_order", {
      ascending: true
    });

  if (error) {
    throw error;
  }

  return data;
}

// =====================================
// テキストブロックを作成
// =====================================

export async function createTextBlock(
  pageId,
  content,
  sortOrder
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

  if (error) {
    throw error;
  }

  return data;
}

// =====================================
// テキストを更新
// =====================================

export async function updateTextBlock(
  blockId,
  content
) {

  const { error } = await supabase
    .from("transfer_blocks")
    .update({
      content
    })
    .eq("id", blockId);

  if (error) {
    throw error;
  }
}

// =====================================
// ブロック削除
// =====================================

export async function deleteBlock(blockId) {

  const { error } = await supabase
    .from("transfer_blocks")
    .delete()
    .eq("id", blockId);

  if (error) {
    throw error;
  }
}
