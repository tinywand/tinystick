/**
 * レベル1：ぼいん入力演習（mode1）
 * - サーバー発行問題（presetQuestions）または母音ランダム生成（連続文字なし）に対応
 * - 半角ローマ字 a/i/u/e/o（大文字許容）入力を画面上でひらがな表示へ変換
 * - Enterで回答確定、不正解・入力途中Enterは同じ問題を再挑戦
 * - 制限時間40秒全体共有、経過時間は小数第2位表示・秒数切り捨てで評価算出
 * - 回答履歴（answers）を保持し、終了時にサーバー側検証（dx-play）へ渡す
 */

const VOWELS = ["あ", "い", "う", "え", "お"];

const ROMAJI_VOWEL_MAP = {
  a: "あ",
  A: "あ",
  i: "い",
  I: "い",
  u: "う",
  U: "う",
  e: "え",
  E: "え",
  o: "お",
  O: "お",
};

/**
 * 同じ文字が連続しないように母音問題をランダム生成する
 * @param {number} length
 * @returns {string}
 */
export function generateVowelQuestion(length) {
  const targetLength = Math.max(1, Math.floor(length));
  let result = "";
  let prev = "";

  for (let idx = 0; idx < targetLength; idx += 1) {
    const candidates = prev ? VOWELS.filter((ch) => ch !== prev) : VOWELS;
    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    result += picked;
    prev = picked;
  }

  return result;
}

/**
 * 半角母音ローマ字（大文字・小文字）をひらがなへ1文字ずつ変換する
 * それ以外の文字（誤打キー等）はそのまま残す
 * @param {string} text
 * @returns {string}
 */
export function convertVowelRomajiToHiragana(text) {
  return String(text ?? "").replace(/[aAiIuUeEoO]/g, (ch) => ROMAJI_VOWEL_MAP[ch] ?? ch);
}

/**
 * レベル1の評価点を算出する
 * - 40.00秒以上: 時間切れ（0点）
 * - 3.00秒未満: チート検知（評価なし）
 * - 3.00〜39.99秒: 切り捨て秒を用いて 100 - (flooredSec - 3) * 2
 * @param {number} elapsedSec
 * @param {number} timeLimitSec
 * @returns {{ status: "cleared" | "timeout" | "cheat", score: number | null, flooredSec: number }}
 */
export function calculateMode1Score(elapsedSec, timeLimitSec = 40) {
  if (elapsedSec >= timeLimitSec) {
    return {
      status: "timeout",
      score: 0,
      flooredSec: timeLimitSec,
    };
  }

  const flooredSec = Math.floor(Math.max(0, elapsedSec));
  if (elapsedSec < 3) {
    return {
      status: "cheat",
      score: null,
      flooredSec,
    };
  }

  const score = Math.max(0, 100 - (flooredSec - 3) * 2);
  return {
    status: "cleared",
    score,
    flooredSec,
  };
}

/**
 * キーボードイベントからCapsLock状態を判定する
 * @param {KeyboardEvent} event
 * @returns {boolean | null} 判定不能時はnull
 */
export function detectCapsLockState(event) {
  if (event && typeof event.getModifierState === "function") {
    return Boolean(event.getModifierState("CapsLock"));
  }
  if (event && typeof event.key === "string" && event.key.length === 1) {
    if (/^[A-Z]$/.test(event.key) && !event.shiftKey) return true;
    if (/^[a-z]$/.test(event.key) && !event.shiftKey) return false;
  }
  return null;
}

/**
 * レベル1の1回分の演習セッションを生成する
 * @param {{ timeLimitSec?: number, minLength?: number, maxLength?: number, presetQuestions?: string[] }} config
 * @param {{
 *   onStateChange?: (state: object) => void,
 *   onTimerTick?: (timing: { elapsedSec: number, remainingSec: number }) => void,
 *   onCheatDetected?: (info: { elapsedSec: number, answers: string[] }) => void,
 *   onFinish?: (result: { cleared: boolean, score: number, elapsedSec: number, flooredSec: number, reason: string, answers: string[] }) => void
 * }} callbacks
 */
export function createMode1Session(config, callbacks = {}) {
  const timeLimitSec = Number(config?.timeLimitSec ?? 40);
  const minLength = Number(config?.minLength ?? 2);
  const maxLength = Number(config?.maxLength ?? 8);
  const totalSteps = maxLength - minLength + 1;
  const presetQuestions =
    Array.isArray(config?.presetQuestions) && config.presetQuestions.length === totalSteps
      ? config.presetQuestions.map((q) => String(q))
      : null;

  let status = "idle"; // "idle" | "running" | "finished"
  let currentLength = minLength;
  let currentQuestion = "";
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

  function pickQuestionForLength(len) {
    const idx = len - minLength;
    if (presetQuestions && presetQuestions[idx]) {
      return presetQuestions[idx];
    }
    return generateVowelQuestion(len);
  }

  function emitState(extra = {}) {
    if (typeof callbacks.onStateChange === "function") {
      callbacks.onStateChange({
        status,
        currentLength,
        minLength,
        maxLength,
        stepIndex: currentLength - minLength + 1,
        totalSteps,
        question: currentQuestion,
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

    emitState({
      feedbackType: "timeout",
      feedbackMessage: "時間切れです。入力を終了します。",
      clearInput: false,
    });

    if (typeof callbacks.onFinish === "function") {
      callbacks.onFinish({
        cleared: false,
        score: 0,
        elapsedSec: timeLimitSec,
        flooredSec: timeLimitSec,
        reason: "timeout",
        answers: [...submittedAnswers],
      });
    }
  }

  function start() {
    clearTimer();
    status = "running";
    currentLength = minLength;
    submittedAnswers = [];
    currentQuestion = pickQuestionForLength(currentLength);
    startTimeMs = performance.now();

    if (typeof callbacks.onTimerTick === "function") {
      callbacks.onTimerTick({ elapsedSec: 0, remainingSec: timeLimitSec });
    }

    emitState({
      feedbackType: "info",
      feedbackMessage: "表示されたひらがなを入力し、Enterキーで確定してください。",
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
   * Enter確定時の回答判定
   * @param {string} rawInput
   */
  function submitAnswer(rawInput) {
    if (status !== "running") return;

    const elapsedSec = getElapsedSec();
    if (elapsedSec >= timeLimitSec) {
      handleTimeout();
      return;
    }

    const normalized = convertVowelRomajiToHiragana(rawInput);

    if (normalized === currentQuestion) {
      submittedAnswers.push(normalized);

      if (currentLength >= maxLength) {
        status = "finished";
        clearTimer();

        const evaluation = calculateMode1Score(elapsedSec, timeLimitSec);
        const clampedElapsed = Math.min(elapsedSec, timeLimitSec);
        const remainingSec = Math.max(0, timeLimitSec - clampedElapsed);

        if (typeof callbacks.onTimerTick === "function") {
          callbacks.onTimerTick({ elapsedSec: clampedElapsed, remainingSec });
        }

        if (evaluation.status === "cheat") {
          if (typeof callbacks.onCheatDetected === "function") {
            callbacks.onCheatDetected({
              elapsedSec: clampedElapsed,
              answers: [...submittedAnswers],
            });
          }
          return;
        }

        if (evaluation.status === "timeout") {
          handleTimeout();
          return;
        }

        emitState({
          feedbackType: "success",
          feedbackMessage: "全問正解です。結果を検証しています...",
          clearInput: false,
        });

        if (typeof callbacks.onFinish === "function") {
          callbacks.onFinish({
            cleared: true,
            score: evaluation.score,
            elapsedSec: clampedElapsed,
            flooredSec: evaluation.flooredSec,
            reason: "cleared",
            answers: [...submittedAnswers],
          });
        }
        return;
      }

      // 次の文字数へ進む
      currentLength += 1;
      currentQuestion = pickQuestionForLength(currentLength);
      emitState({
        feedbackType: "success",
        feedbackMessage: `正解！ 次は${currentLength}文字です。`,
        clearInput: true,
      });
      return;
    }

    // 不正解（誤答・入力途中Enter）：同じ問題で再挑戦
    emitState({
      feedbackType: "error",
      feedbackMessage: "不正解です。同じ問題をもう一度入力してください。",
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
