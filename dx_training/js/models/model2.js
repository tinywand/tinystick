/**
 * レベル2〜4共通：用語入力演習（model2）
 * - 日本語ローマ字（訓令式・ヘボン式・促音・拗音・nn/n 等）をリアルタイムでひらがな変換表示
 * - 複数ローマ字表記を自動正解判定
 * - 固定問題数・同一プレイ中重複なし・不正解時は0点で次問題へ進行
 * - 8割（基本満点の80%）以上かつ時間内完了で残り時間ボーナス付与＆次レベル解放
 * - 5秒未満での全問完了はチート検知コールバックを発火
 */

const ROMAJI_TABLE = {
  // 4文字
  xtsu: "っ",
  ltsu: "っ",

  // 3文字（拗音・外来音・小文字）
  kya: "きゃ", kyi: "きぃ", kyu: "きゅ", kye: "きぇ", kyo: "きょ",
  gya: "ぎゃ", gyi: "ぎぃ", gyu: "ぎゅ", gye: "ぎぇ", gyo: "ぎょ",
  sya: "しゃ", syi: "しぃ", syu: "しゅ", sye: "しぇ", syo: "しょ",
  sha: "しゃ", shi: "し",   shu: "しゅ", she: "しぇ", sho: "しょ",
  zya: "じゃ", zyi: "じぃ", zyu: "じゅ", zye: "じぇ", zyo: "じょ",
  jya: "じゃ", jyi: "じぃ", jyu: "じゅ", jye: "じぇ", jyo: "じょ",
  tya: "ちゃ", tyi: "ちぃ", tyu: "ちゅ", tye: "ちぇ", tyo: "ちょ",
  cha: "ちゃ", chi: "ち",   chu: "ちゅ", che: "ちぇ", cho: "ちょ",
  cya: "ちゃ", cyi: "ちぃ", cyu: "ちゅ", cye: "ちぇ", cyo: "ちょ",
  tsu: "つ",   tsa: "つぁ", tsi: "つぃ", tse: "つぇ", tso: "つぉ",
  tha: "てゃ", thi: "てぃ", thu: "てゅ", the: "てぇ", tho: "てょ",
  dya: "ぢゃ", dyi: "ぢぃ", dyu: "ぢゅ", dye: "ぢぇ", dyo: "ぢょ",
  dha: "でゃ", dhi: "でぃ", dhu: "でゅ", dhe: "でぇ", dho: "でょ", dzu: "づ",
  nya: "にゃ", nyi: "にぃ", nyu: "にゅ", nye: "にぇ", nyo: "にょ",
  hya: "ひゃ", hyi: "ひぃ", hyu: "ひゅ", hye: "ひぇ", hyo: "ひょ",
  bya: "びゃ", byi: "びぃ", byu: "びゅ", bye: "びぇ", byo: "びょ",
  pya: "ぴゃ", pyi: "ぴぃ", pyu: "ぴゅ", pye: "ぴぇ", pyo: "ぴょ",
  mya: "みゃ", myi: "みぃ", myu: "みゅ", mye: "みぇ", myo: "みょ",
  rya: "りゃ", ryi: "りぃ", ryu: "りゅ", rye: "りぇ", ryo: "りょ",
  fya: "ふゃ", fyi: "ふぃ", fyu: "ふゅ", fye: "ふぇ", fyo: "ふょ",
  wha: "うぁ", whi: "うぃ", whe: "うぇ", who: "うぉ",
  kwa: "くぁ", gwa: "ぐぁ",
  xya: "ゃ",   xyu: "ゅ",   xyo: "ょ",   xtu: "っ",   xwa: "ゎ",
  lya: "ゃ",   lyu: "ゅ",   lyo: "ょ",   ltu: "っ",   lwa: "ゎ",

  // 2文字
  ka: "か", ki: "き", ku: "く", ke: "け", ko: "こ",
  ca: "か", ci: "し", cu: "く", ce: "せ", co: "こ",
  ga: "が", gi: "ぎ", gu: "ぐ", ge: "げ", go: "ご",
  sa: "さ", si: "し", su: "す", se: "せ", so: "そ",
  za: "ざ", zi: "じ", zu: "ず", ze: "ぜ", zo: "ぞ",
  ja: "じゃ", ji: "じ", ju: "じゅ", je: "じぇ", jo: "じょ",
  ta: "た", ti: "ち", tu: "つ", te: "て", to: "と",
  da: "だ", di: "ぢ", du: "づ", de: "で", do: "ど",
  na: "な", ni: "に", nu: "ぬ", ne: "ね", no: "の",
  ha: "は", hi: "ひ", hu: "ふ", he: "へ", ho: "ほ",
  fa: "ふぁ", fi: "ふぃ", fu: "ふ", fe: "ふぇ", fo: "ふぉ",
  ba: "ば", bi: "び", bu: "ぶ", be: "べ", bo: "ぼ",
  pa: "ぱ", pi: "ぴ", pu: "ぷ", pe: "ぺ", po: "ぽ",
  ma: "ま", mi: "み", mu: "む", me: "め", mo: "も",
  ya: "や", yi: "い", yu: "ゆ", ye: "いぇ", yo: "よ",
  ra: "ら", ri: "り", ru: "る", re: "れ", ro: "ろ",
  wa: "わ", wi: "うぃ", wu: "う", we: "うぇ", wo: "を",
  va: "ゔぁ", vi: "ゔぃ", vu: "ゔ", ve: "ゔぇ", vo: "ゔぉ",
  qa: "くぁ", qi: "くぃ", qu: "く", qe: "くぇ", qo: "くぉ",
  xa: "ぁ", xi: "ぃ", xu: "ぅ", xe: "ぇ", xo: "ぉ",
  la: "ぁ", li: "ぃ", lu: "ぅ", le: "ぇ", lo: "ぉ",
  nn: "ん", "n'": "ん", xn: "ん",

  // 1文字
  a: "あ", i: "い", u: "う", e: "え", o: "お",
  "-": "ー",
};

const DOUBLE_CONSONANT_SET = new Set([
  "b", "c", "d", "f", "g", "h", "j", "k", "m",
  "p", "q", "r", "s", "t", "v", "w", "x", "y", "z",
]);

/**
 * ローマ字入力をひらがなへ変換する（大文字許容・複数表記対応）
 * - finalize=false（入力中リアルタイム変換）：未確定の子音はそのまま保持
 * - finalize=true（Enter確定時）：末尾の単独 'n' も 'ん' として確定
 * @param {string} text
 * @param {{ finalize?: boolean }} options
 * @returns {string}
 */
export function convertRomajiToHiragana(text, options = {}) {
  const finalize = Boolean(options.finalize);
  const src = String(text ?? "");
  const lower = src.toLowerCase();
  let out = "";
  let i = 0;

  while (i < src.length) {
    const ch = lower[i];

    // ASCII英字・アポストロフィ・ハイフン以外はそのまま残す（ひらがな等）
    if (!/[a-z'\-]/.test(ch)) {
      out += src[i];
      i += 1;
      continue;
    }

    // 4文字〜1文字の最長一致（ただし 'n' の後ろ判定は特別処理）
    let matched = false;
    for (const len of [4, 3, 2]) {
      if (i + len <= lower.length) {
        const chunk = lower.slice(i, i + len);
        if (ROMAJI_TABLE[chunk]) {
          out += ROMAJI_TABLE[chunk];
          i += len;
          matched = true;
          break;
        }
      }
    }
    if (matched) continue;

    // 促音：同じ子音の連続（kk, ss, tt 等）および tch / tcy（例: netchuushou, netcyuusyou）
    if (i + 1 < lower.length) {
      const next = lower[i + 1];
      if (DOUBLE_CONSONANT_SET.has(ch) && ch === next) {
        out += "っ";
        i += 1;
        continue;
      }
      if (ch === "t") {
        const nextTwo = lower.slice(i + 1, i + 3);
        if (nextTwo === "ch" || nextTwo === "cy") {
          out += "っ";
          i += 1;
          continue;
        }
      }
    }

    // 「ん」：n の直後に a,i,u,e,o,y,n,' 以外の文字が来た場合
    if (ch === "n") {
      if (i + 1 < lower.length) {
        const next = lower[i + 1];
        if (!/[aiueoyn']/.test(next)) {
          out += "ん";
          i += 1;
          continue;
        }
      } else if (finalize) {
        out += "ん";
        i += 1;
        continue;
      }
    }

    // 1文字（母音 a/i/u/e/o や '-'）
    if (ROMAJI_TABLE[ch]) {
      out += ROMAJI_TABLE[ch];
      i += 1;
      continue;
    }

    // 未確定の子音等はそのまま残す（リアルタイム入力中）
    out += src[i];
    i += 1;
  }

  return out;
}

/**
 * レベル2〜4の評価点を算出する
 * - 5秒未満で全問終了: チート検知
 * - 時間内完了かつ基本満点の8割以上: 基本点 + 切り捨て残り秒 × timeBonusPerSec
 * - 時間切れまたは8割未満: 基本点のみ（残り時間ボーナス無し）
 * @param {{
 *   correctCount: number,
 *   pointsPerQuestion: number,
 *   timeBonusPerSec: number,
 *   unlockScore: number,
 *   elapsedSec: number,
 *   timeLimitSec: number,
 *   cheatThresholdSec?: number,
 *   timedOut: boolean
 * }} params
 */
export function calculateModel2Score({
  correctCount,
  pointsPerQuestion,
  timeBonusPerSec,
  unlockScore,
  elapsedSec,
  timeLimitSec,
  cheatThresholdSec = 5,
  timedOut,
}) {
  const baseScore = Math.max(0, Math.floor(correctCount)) * Number(pointsPerQuestion);

  if (!timedOut && elapsedSec < cheatThresholdSec) {
    return {
      status: "cheat",
      score: null,
      baseScore,
      timeBonus: 0,
      cleared: false,
      flooredRemainingSec: 0,
    };
  }

  const reachedUnlockBase = baseScore >= Number(unlockScore);
  const remainingSec = Math.max(0, Number(timeLimitSec) - Math.max(0, Number(elapsedSec)));
  const flooredRemainingSec = Math.floor(remainingSec);

  // 時間切れ・8割未満は残り時間ボーナス無し
  const timeBonus =
    !timedOut && reachedUnlockBase ? flooredRemainingSec * Number(timeBonusPerSec) : 0;
  const totalScore = baseScore + timeBonus;
  const cleared = totalScore >= Number(unlockScore);

  return {
    status: timedOut ? "timeout" : cleared ? "cleared" : "failed",
    score: totalScore,
    baseScore,
    timeBonus,
    cleared,
    flooredRemainingSec,
  };
}

/**
 * レベル2〜4の1回分の演習セッションを生成する
 * @param {{
 *   level: number,
 *   timeLimitSec: number,
 *   questionCount: number,
 *   pointsPerQuestion: number,
 *   timeBonusPerSec: number,
 *   maxBaseScore: number,
 *   unlockScore: number,
 *   cheatThresholdSec?: number,
 *   presetQuestions: Array<{ id: number, word: string, reading: string, baseRomaji?: string, category?: string }>
 * }} config
 * @param {{
 *   onStateChange?: (state: object) => void,
 *   onTimerTick?: (timing: { elapsedSec: number, remainingSec: number }) => void,
 *   onCheatDetected?: (info: { elapsedSec: number, answers: Array<{ id: number, answer: string }> }) => void,
 *   onFinish?: (result: object) => void
 * }} callbacks
 */
export function createModel2Session(config, callbacks = {}) {
  const timeLimitSec = Number(config?.timeLimitSec ?? 60);
  const pointsPerQuestion = Number(config?.pointsPerQuestion ?? 10);
  const timeBonusPerSec = Number(config?.timeBonusPerSec ?? 1);
  const unlockScore = Number(config?.unlockScore ?? 120);
  const cheatThresholdSec = Number(config?.cheatThresholdSec ?? 5);
  const questions = Array.isArray(config?.presetQuestions) ? [...config.presetQuestions] : [];
  const totalQuestions = questions.length;

  let status = "idle"; // "idle" | "running" | "finished"
  let currentIndex = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let submittedAnswers = [];
  let startTimeMs = 0;
  let timerId = null;

  function clearTimer() {
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
  }

  function getElapsedSec() {
    if (status === "idle") return 0;
    return Math.max(0, (performance.now() - startTimeMs) / 1000);
  }

  function emitState(extra = {}) {
    if (typeof callbacks.onStateChange === "function") {
      const q = questions[currentIndex] || null;
      callbacks.onStateChange({
        status,
        currentIndex,
        totalQuestions,
        correctCount,
        wrongCount,
        question: q,
        ...extra,
      });
    }
  }

  function handleTimeout() {
    if (status !== "running") return;
    status = "finished";
    clearTimer();

    if (typeof callbacks.onTimerTick === "function") {
      callbacks.onTimerTick({ elapsedSec: timeLimitSec, remainingSec: 0 });
    }

    const evaluation = calculateModel2Score({
      correctCount,
      pointsPerQuestion,
      timeBonusPerSec,
      unlockScore,
      elapsedSec: timeLimitSec,
      timeLimitSec,
      cheatThresholdSec,
      timedOut: true,
    });

    emitState({
      feedbackType: "timeout",
      feedbackMessage: "時間切れです。入力を終了します。",
      clearInput: false,
    });

    if (typeof callbacks.onFinish === "function") {
      callbacks.onFinish({
        cleared: false,
        timedOut: true,
        score: evaluation.score,
        baseScore: evaluation.baseScore,
        timeBonus: 0,
        correctCount,
        totalQuestions,
        elapsedSec: timeLimitSec,
        answers: [...submittedAnswers],
      });
    }
  }

  function start() {
    clearTimer();
    if (totalQuestions === 0) {
      emitState({
        feedbackType: "error",
        feedbackMessage: "出題データがありません。",
        clearInput: false,
      });
      return;
    }

    status = "running";
    currentIndex = 0;
    correctCount = 0;
    wrongCount = 0;
    submittedAnswers = [];
    startTimeMs = performance.now();

    if (typeof callbacks.onTimerTick === "function") {
      callbacks.onTimerTick({ elapsedSec: 0, remainingSec: timeLimitSec });
    }

    emitState({
      feedbackType: "info",
      feedbackMessage: "ふりがなをローマ字で入力し、Enterキーで確定してください。",
      clearInput: true,
    });

    timerId = window.setInterval(() => {
      if (status !== "running") {
        clearTimer();
        return;
      }
      const elapsedSec = getElapsedSec();
      if (elapsedSec >= timeLimitSec) {
        handleTimeout();
        return;
      }
      const remainingSec = Math.max(0, timeLimitSec - elapsedSec);
      if (typeof callbacks.onTimerTick === "function") {
        callbacks.onTimerTick({ elapsedSec, remainingSec });
      }
    }, 25);
  }

  function stop() {
    clearTimer();
    status = "idle";
  }

  /**
   * Enter確定時の回答判定（不正解でも0点にして次の問題へ進む）
   * @param {string} rawInput
   */
  function submitAnswer(rawInput) {
    if (status !== "running") return;

    const elapsedSec = getElapsedSec();
    if (elapsedSec >= timeLimitSec) {
      handleTimeout();
      return;
    }

    const currentQ = questions[currentIndex];
    if (!currentQ) return;

    const normalized = convertRomajiToHiragana(rawInput, { finalize: true }).trim();
    const isCorrect = normalized === currentQ.reading;

    submittedAnswers.push({
      id: currentQ.id,
      answer: normalized,
    });

    if (isCorrect) {
      correctCount += 1;
    } else {
      wrongCount += 1;
    }

    const isLastQuestion = currentIndex + 1 >= totalQuestions;
    if (isLastQuestion) {
      status = "finished";
      clearTimer();

      const clampedElapsed = Math.min(elapsedSec, timeLimitSec);
      const remainingSec = Math.max(0, timeLimitSec - clampedElapsed);
      if (typeof callbacks.onTimerTick === "function") {
        callbacks.onTimerTick({ elapsedSec: clampedElapsed, remainingSec });
      }

      const evaluation = calculateModel2Score({
        correctCount,
        pointsPerQuestion,
        timeBonusPerSec,
        unlockScore,
        elapsedSec: clampedElapsed,
        timeLimitSec,
        cheatThresholdSec,
        timedOut: false,
      });

      if (evaluation.status === "cheat") {
        if (typeof callbacks.onCheatDetected === "function") {
          callbacks.onCheatDetected({
            elapsedSec: clampedElapsed,
            answers: [...submittedAnswers],
          });
        }
        return;
      }

      emitState({
        feedbackType: isCorrect ? "success" : "error",
        feedbackMessage: "全問の入力が完了しました。結果を検証しています...",
        clearInput: false,
      });

      if (typeof callbacks.onFinish === "function") {
        callbacks.onFinish({
          cleared: evaluation.cleared,
          timedOut: false,
          score: evaluation.score,
          baseScore: evaluation.baseScore,
          timeBonus: evaluation.timeBonus,
          correctCount,
          totalQuestions,
          elapsedSec: clampedElapsed,
          answers: [...submittedAnswers],
        });
      }
      return;
    }

    // 次の問題へ進む
    currentIndex += 1;
    emitState({
      feedbackType: isCorrect ? "success" : "error",
      feedbackMessage: isCorrect
        ? `正解！（+${pointsPerQuestion}点） 次の問題です。`
        : `不正解（正解：${currentQ.reading}） 次の問題へ進みます。`,
      clearInput: true,
    });
  }

  return {
    start,
    stop,
    submitAnswer,
    getStatus: () => status,
  };
}
