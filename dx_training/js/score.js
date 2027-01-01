/**
 * DX能力向上システム 演習セッション・評価・ランキング取得モジュール
 */

import { supabase } from "./supabase-client.js?v=20270101f";
import { sanitizeUserError } from "./auth.js?v=20270101f";

const NETWORK_ERROR_MESSAGE =
  "通信エラーが発生しました。ネットワーク接続を確認して再度お試しください。";

function isLikelyNetworkError(err) {
  const msg = String(err?.message ?? err ?? "").toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("network") ||
    msg.includes("load failed") ||
    err?.status === 0
  );
}

async function extractFunctionError(data, error, fallback) {
  if (data && typeof data.error === "string") {
    return sanitizeUserError(data.error, fallback);
  }
  if (error?.context && typeof error.context.json === "function") {
    try {
      const body = await error.context.json();
      if (body && typeof body.error === "string") {
        return sanitizeUserError(body.error, fallback);
      }
    } catch {
      // JSON解析失敗時はフォールバック
    }
  }
  if (isLikelyNetworkError(error)) {
    return NETWORK_ERROR_MESSAGE;
  }
  return sanitizeUserError(error?.message, fallback);
}

/**
 * サーバー側で演習セッションを開始し、問題とセッションIDを受け取る
 * @param {number} level
 */
export async function startPlaySession(level) {
  try {
    const { data, error } = await supabase.functions.invoke("dx-play", {
      body: {
        action: "start",
        level,
      },
    });

    if (error || !data?.success || !data?.sessionId || !Array.isArray(data?.questions)) {
      if (error) console.error("play start error:", error);
      const msg = await extractFunctionError(
        data,
        error,
        "演習の開始準備に失敗しました。時間をおいて再度お試しください。"
      );
      return { ok: false, error: msg };
    }

    return {
      ok: true,
      sessionId: String(data.sessionId),
      questions: data.questions,
      timeLimitSec: Number(data.timeLimitSec ?? 40),
    };
  } catch (err) {
    console.error("startPlaySession exception:", err);
    return { ok: false, error: NETWORK_ERROR_MESSAGE };
  }
}

/**
 * 演習終了時に回答内容と画面計測時間をサーバーへ送り、検証・保存する
 * @param {{ sessionId: string, answers: Array<unknown>, clientTimeout: boolean, clientElapsedSec?: number }} payload
 */
export async function finishPlaySession({
  sessionId,
  answers,
  clientTimeout,
  clientElapsedSec,
}) {
  const numericClientElapsed = Number.isFinite(clientElapsedSec)
    ? Math.max(0, Number(clientElapsedSec.toFixed(2)))
    : null;

  try {
    const { data, error } = await supabase.functions.invoke("dx-play", {
      body: {
        action: "finish",
        sessionId,
        answers: Array.isArray(answers) ? answers : [],
        clientTimeout: Boolean(clientTimeout),
        clientElapsedSec: numericClientElapsed,
      },
    });

    if (error || !data?.success) {
      if (error) console.error("play finish error:", error);
      const msg = await extractFunctionError(
        data,
        error,
        "評価の検証・保存に失敗しました。通信状況を確認してください。"
      );
      return { ok: false, error: msg };
    }

    return {
      ok: true,
      status: data.status,
      score: typeof data.score === "number" ? data.score : 0,
      baseScore: typeof data.baseScore === "number" ? data.baseScore : null,
      timeBonus: typeof data.timeBonus === "number" ? data.timeBonus : 0,
      correctCount: typeof data.correctCount === "number" ? data.correctCount : null,
      totalQuestions: typeof data.totalQuestions === "number" ? data.totalQuestions : null,
      elapsedSec: typeof data.elapsedSec === "number" ? data.elapsedSec : 0,
      flooredSec: typeof data.flooredSec === "number" ? data.flooredSec : 0,
      clearedForUnlock: Boolean(data.clearedForUnlock),
      bestScore: typeof data.bestScore === "number" ? data.bestScore : null,
      lastScore: typeof data.lastScore === "number" ? data.lastScore : null,
      isNewBest: Boolean(data.isNewBest),
    };
  } catch (err) {
    console.error("finishPlaySession exception:", err);
    return { ok: false, error: NETWORK_ERROR_MESSAGE };
  }
}

/**
 * 中断したセッションを閉じる
 * @param {string} sessionId
 */
export async function abortPlaySession(sessionId) {
  if (!sessionId) return;
  try {
    await supabase.functions.invoke("dx-play", {
      body: {
        action: "abort",
        sessionId,
      },
    });
  } catch (err) {
    console.error("abortPlaySession error:", err);
  }
}

/**
 * ログイン中ユーザーの最高評価・前回評価を取得する
 * @param {string} userId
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
 * 各レベルの自己ベストと解放状態を取得する
 * @returns {Promise<{ ok: boolean, levelBestMap: Record<number, number>, clearedLevels: number[] }>}
 */
export async function getUserLevelProgress() {
  try {
    const { data, error } = await supabase.rpc("dx_get_my_level_progress");
    if (error) {
      console.error("dx_get_my_level_progress error:", error);
      return { ok: false, levelBestMap: {}, clearedLevels: [] };
    }

    const rows = Array.isArray(data) ? data : [];
    const levelBestMap = {};
    const clearedLevels = [];
    for (const row of rows) {
      const lv = Number(row.level);
      if (!Number.isFinite(lv)) continue;
      if (typeof row.best_score === "number") {
        levelBestMap[lv] = row.best_score;
      }
      if (row.cleared_for_unlock) {
        clearedLevels.push(lv);
      }
    }
    return { ok: true, levelBestMap, clearedLevels };
  } catch (err) {
    console.error("getUserLevelProgress exception:", err);
    return { ok: false, levelBestMap: {}, clearedLevels: [] };
  }
}

/**
 * ワールドレコード（全レベル共通・上位N名）を取得する
 * @param {number} limit
 */
export async function getWorldRanking(limit = 5) {
  try {
    const { data, error } = await supabase.rpc("dx_get_top_ranking", {
      p_limit: limit,
    });

    if (error) {
      console.error("dx_get_top_ranking error:", error);
      return { ok: false, message: "読み込み失敗", items: [] };
    }

    const rows = Array.isArray(data) ? data : [];
    const items = rows.map((row, idx) => ({
      rank: typeof row.rank === "number" ? row.rank : idx + 1,
      displayName: String(row.display_name ?? "---"),
      bestScore: typeof row.best_score === "number" ? row.best_score : 0,
    }));

    return { ok: true, items };
  } catch (err) {
    console.error("getWorldRanking exception:", err);
    return { ok: false, message: "通信エラー", items: [] };
  }
}

/**
 * レベル別ランキング（選択中レベル・上位N名）を取得する
 * @param {number} level
 * @param {number} limit
 */
export async function getLevelRanking(level, limit = 5) {
  try {
    const { data, error } = await supabase.rpc("dx_get_level_ranking", {
      p_level: level,
      p_limit: limit,
    });

    if (error) {
      console.error("dx_get_level_ranking error:", error);
      return { ok: false, message: "読み込み失敗", items: [] };
    }

    const rows = Array.isArray(data) ? data : [];
    const items = rows.map((row, idx) => ({
      rank: typeof row.rank === "number" ? row.rank : idx + 1,
      displayName: String(row.display_name ?? "---"),
      bestScore: typeof row.best_score === "number" ? row.best_score : 0,
    }));

    return { ok: true, items };
  } catch (err) {
    console.error("getLevelRanking exception:", err);
    return { ok: false, message: "通信エラー", items: [] };
  }
}
