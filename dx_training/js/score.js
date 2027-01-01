/**
 * DX能力向上システム 評価保存・ランキング取得モジュール（Supabase 連携）
 * - DB内部エラーや英語システムエラーをフロント画面へ一切露出しない
 */

import { supabase } from "./supabase-client.js?v=20270101c";
import { sanitizeUserError } from "./auth.js?v=20270101c";

/**
 * ログイン中ユーザーの最高評価・前回評価を取得する
 * @param {string} userId
 * @returns {Promise<{ ok: boolean, bestScore: number | null, lastScore: number | null }>}
 */
export async function getUserScoreSummary(userId) {
  try {
    const { data, error } = await supabase
      .from("dx_score_summaries")
      .select("best_score, last_score")
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      console.error("getUserScoreSummary error:", error);
      return { ok: false, bestScore: null, lastScore: null };
    }

    if (!data) {
      return { ok: true, bestScore: null, lastScore: null };
    }

    return {
      ok: true,
      bestScore: typeof data.best_score === "number" ? data.best_score : null,
      lastScore: typeof data.last_score === "number" ? data.last_score : null,
    };
  } catch (err) {
    console.error("getUserScoreSummary exception:", err);
    return { ok: false, bestScore: null, lastScore: null };
  }
}

/**
 * 演習終了時の評価を Supabase に記録する（全プレイ履歴＋最高・前回評価更新）
 * @param {{ level: number, score: number, elapsedSec: number, cleared: boolean }} payload
 * @returns {Promise<{ ok: boolean, bestScore: number | null, lastScore: number | null, isNewBest: boolean, error?: string }>}
 */
export async function saveScore(payload) {
  const { level, score, elapsedSec, cleared } = payload;
  const numericScore = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0;
  const numericElapsed = Number.isFinite(elapsedSec) ? Math.max(0, Number(elapsedSec.toFixed(2))) : 0;

  try {
    const { data, error } = await supabase.rpc("dx_record_score", {
      p_level: level,
      p_score: numericScore,
      p_elapsed_sec: numericElapsed,
      p_cleared: Boolean(cleared),
    });

    if (error) {
      console.error("dx_record_score error:", error);
      return {
        ok: false,
        bestScore: null,
        lastScore: numericScore,
        isNewBest: false,
        error: sanitizeUserError(
          error.message,
          "評価の保存に失敗しました。通信状況を確認してください。"
        ),
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    return {
      ok: true,
      bestScore: typeof row?.best_score === "number" ? row.best_score : numericScore,
      lastScore: typeof row?.last_score === "number" ? row.last_score : numericScore,
      isNewBest: Boolean(row?.is_new_best),
    };
  } catch (err) {
    console.error("saveScore exception:", err);
    return {
      ok: false,
      bestScore: null,
      lastScore: numericScore,
      isNewBest: false,
      error: "通信エラーが発生しました。ネットワーク接続を確認してください。",
    };
  }
}

/**
 * 上位ランキングを取得する（同点時は先に高評価を出した人優先）
 * @param {number} limit
 * @returns {Promise<{ implemented: boolean, ok: boolean, message?: string, items: Array<{ rank: number, displayName: string, bestScore: number }> }>}
 */
export async function getTopRanking(limit = 3) {
  try {
    const { data, error } = await supabase.rpc("dx_get_top_ranking", {
      p_limit: limit,
    });

    if (error) {
      console.error("dx_get_top_ranking error:", error);
      return {
        implemented: true,
        ok: false,
        message: "読み込み失敗",
        items: [],
      };
    }

    const rows = Array.isArray(data) ? data : [];
    const items = rows.map((row, idx) => ({
      rank: typeof row.rank === "number" ? row.rank : idx + 1,
      displayName: String(row.display_name ?? "---"),
      bestScore: typeof row.best_score === "number" ? row.best_score : 0,
    }));

    return {
      implemented: true,
      ok: true,
      items,
    };
  } catch (err) {
    console.error("getTopRanking exception:", err);
    return {
      implemented: true,
      ok: false,
      message: "通信エラー",
      items: [],
    };
  }
}
