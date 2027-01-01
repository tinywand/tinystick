/**
 * DX能力向上システム 演習セッション・評価・ランキング取得モジュール
 */

import { supabase } from "./supabase-client.js?v=20270101e";
import { sanitizeUserError } from "./auth.js?v=20270101e";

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
 * @returns {Promise<{ ok: boolean, sessionId?: string, questions?: string[], timeLimitSec?: number, error?: string }>}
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
      questions: data.questions.map((q) => String(q)),
      timeLimitSec: Number(data.timeLimitSec ?? 40),
    };
  } catch (err) {
    console.error("startPlaySession exception:", err);
    return { ok: false, error: NETWORK_ERROR_MESSAGE };
  }
}

/**
 * 演習終了時に回答内容と画面計測時間をサーバーへ送り、検証・保存する
 * @param {{ sessionId: string, answers: string[], clientTimeout: boolean, clientElapsedSec?: number }} payload
 * @returns {Promise<{
 *   ok: boolean,
 *   status?: "cleared" | "timeout" | "cheat",
 *   score?: number,
 *   elapsedSec?: number,
 *   flooredSec?: number,
 *   bestScore?: number | null,
 *   lastScore?: number | null,
 *   isNewBest?: boolean,
 *   error?: string
 * }>}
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
      elapsedSec: typeof data.elapsedSec === "number" ? data.elapsedSec : 0,
      flooredSec: typeof data.flooredSec === "number" ? data.flooredSec : 0,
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
 * 中断したセッションをサーバー側で閉じる（失敗してもUIを止めない）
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
