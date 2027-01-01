/**
 * 評価保存・取得モジュール（Supabase連動までの暫定実装）
 * - 最高評価・前回評価：ブラウザ内（localStorage）にユーザー別保存
 * - ランキング（上位3名）：Supabase連動までは「未実装」を返却
 */

const STORAGE_KEY_SCORES = "dx_training_scores_v1";

function loadAllScores() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_SCORES);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveAllScores(map) {
  try {
    window.localStorage.setItem(STORAGE_KEY_SCORES, JSON.stringify(map));
  } catch {
    // ストレージ制限時は無視
  }
}

/**
 * 指定ユーザーの最高評価・前回評価を取得する
 * @param {string} userId
 * @returns {Promise<{ bestScore: number | null, lastScore: number | null }>}
 */
export async function getUserScoreSummary(userId) {
  const all = loadAllScores();
  const record = all[userId];
  if (!record || typeof record !== "object") {
    return { bestScore: null, lastScore: null };
  }
  return {
    bestScore: typeof record.bestScore === "number" ? record.bestScore : null,
    lastScore: typeof record.lastScore === "number" ? record.lastScore : null,
  };
}

/**
 * 演習終了時の評価を保存する
 * - 最高評価：これまでの記録を上回った場合のみ更新
 * - 前回評価：終了ごとに更新
 * @param {{ userId: string, username: string, level: number, score: number, elapsedSec: number, cleared: boolean }} payload
 * @returns {Promise<{ bestScore: number, lastScore: number, isNewBest: boolean }>}
 */
export async function saveScore(payload) {
  const { userId, username, level, score, elapsedSec, cleared } = payload;
  const numericScore = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0;

  const all = loadAllScores();
  const prev = all[userId] && typeof all[userId] === "object" ? all[userId] : null;
  const prevBest = prev && typeof prev.bestScore === "number" ? prev.bestScore : null;

  const isNewBest = prevBest === null || numericScore > prevBest;
  const nextBest = isNewBest ? numericScore : prevBest;

  all[userId] = {
    userId,
    username,
    bestScore: nextBest,
    lastScore: numericScore,
    lastLevel: level,
    lastElapsedSec: elapsedSec,
    lastCleared: Boolean(cleared),
    updatedAt: new Date().toISOString(),
  };

  saveAllScores(all);

  return {
    bestScore: nextBest,
    lastScore: numericScore,
    isNewBest,
  };
}

/**
 * 上位3名ランキングを取得する（Supabase連動時に実装予定）
 * @param {number} limit
 * @returns {Promise<{ implemented: boolean, message: string, items: Array<{ rank: number, username: string, bestScore: number }> }>}
 */
export async function getTopRanking(limit = 3) {
  void limit;
  return {
    implemented: false,
    message: "未実装",
    items: [],
  };
}
