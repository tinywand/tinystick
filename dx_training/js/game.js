/**
 * DX能力向上システム 全体制御（main.html用）
 * - レベル設定（levels.json）の読み込みとテーマ切替
 * - 開始時に Edge Function（dx-play）から問題・セッションIDを取得
 * - 終了時に回答内容のみをサーバーへ送り、サーバー時計と正解照合で正式採点・保存
 * - 上位3名ランキングおよび最高・前回評価を即時更新
 */

import { logout, requireAuthenticatedProfile } from "./auth.js?v=20270101d";
import {
  abortPlaySession,
  finishPlaySession,
  getTopRanking,
  getUserScoreSummary,
  startPlaySession,
} from "./score.js?v=20270101d";
import {
  convertVowelRomajiToHiragana,
  createMode1Session,
  detectCapsLockState,
} from "./models/mode1.js?v=20270101d";

const TOTAL_LEVEL_COUNT = 8;
const RESTART_COOLDOWN_MS = 5000;

const dom = {
  usernameDisplay: document.getElementById("usernameDisplay"),
  bestScoreDisplay: document.getElementById("bestScoreDisplay"),
  lastScoreDisplay: document.getElementById("lastScoreDisplay"),
  rankingBody: document.getElementById("rankingBody"),
  levelList: document.getElementById("levelList"),
  logoutBtn: document.getElementById("logoutBtn"),

  activeLevelLabel: document.getElementById("activeLevelLabel"),
  formulaText: document.getElementById("formulaText"),
  remainingTimeDisplay: document.getElementById("remainingTimeDisplay"),
  elapsedTimeDisplay: document.getElementById("elapsedTimeDisplay"),
  progressText: document.getElementById("progressText"),
  progressCells: document.getElementById("progressCells"),

  capsLockWarning: document.getElementById("capsLockWarning"),
  questionDisplay: document.getElementById("questionDisplay"),
  answerInput: document.getElementById("answerInput"),
  feedbackDisplay: document.getElementById("feedbackDisplay"),

  startBtn: document.getElementById("startBtn"),
  abortBtn: document.getElementById("abortBtn"),
  retryInitBtn: document.getElementById("retryInitBtn"),

  resultPanel: document.getElementById("resultPanel"),
  resultStatus: document.getElementById("resultStatus"),
  resultElapsed: document.getElementById("resultElapsed"),
  resultScore: document.getElementById("resultScore"),
  resultNote: document.getElementById("resultNote"),

  statusBarState: document.getElementById("statusBarState"),
  statusBarDetail: document.getElementById("statusBarDetail"),
};

let currentUser = null;
let levelsConfig = [];
let activeLevelConfig = null;
let activeSession = null;
let activeServerSessionId = null;
let isComposing = false;
let isBusy = false; // 開始通信中・保存通信中
let eventsBound = false;
let restartCooldownUntilMs = 0;

function formatScore(value) {
  return typeof value === "number" ? `${value} 点` : "---";
}

function formatSeconds(sec) {
  return `${Number(sec).toFixed(2)} 秒`;
}

function setFeedback(type, message) {
  dom.feedbackDisplay.textContent = message;
  dom.feedbackDisplay.dataset.type = type || "idle";
}

function setCapsLockWarning(isOn) {
  if (isOn === null) return;
  dom.capsLockWarning.hidden = !isOn;
}

function renderProgressCells(minLength, maxLength, currentLength, completedAll = false) {
  dom.progressCells.innerHTML = "";
  for (let len = minLength; len <= maxLength; len += 1) {
    const cell = document.createElement("div");
    cell.className = "step-cell";
    cell.textContent = `${len}文字`;
    if (completedAll || len < currentLength) {
      cell.classList.add("is-done");
    } else if (len === currentLength) {
      cell.classList.add("is-current");
    }
    dom.progressCells.appendChild(cell);
  }
}

function formatLevelTitle(levelCfg) {
  if (levelCfg.name) {
    return `レベル${levelCfg.level}：${levelCfg.name}`;
  }
  return `レベル${levelCfg.level}`;
}

async function refreshScoreSummary() {
  const summary = await getUserScoreSummary(currentUser.userId);
  dom.bestScoreDisplay.textContent = formatScore(summary.bestScore);
  dom.lastScoreDisplay.textContent = formatScore(summary.lastScore);
}

async function refreshRanking() {
  const ranking = await getTopRanking(3);
  dom.rankingBody.innerHTML = "";

  if (!ranking.ok) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 3;
    td.className = "ranking-unimplemented";
    td.textContent = ranking.message || "読み込み失敗";
    tr.appendChild(td);
    dom.rankingBody.appendChild(tr);
    return;
  }

  if (ranking.items.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 3;
    td.className = "ranking-unimplemented";
    td.textContent = "まだ記録がありません";
    tr.appendChild(td);
    dom.rankingBody.appendChild(tr);
    return;
  }

  for (let idx = 0; idx < 3; idx += 1) {
    const item = ranking.items[idx];
    const tr = document.createElement("tr");
    if (item && currentUser && item.displayName === currentUser.displayName) {
      tr.classList.add("ranking-row-self");
    }

    const rankTd = document.createElement("td");
    const nameTd = document.createElement("td");
    const scoreTd = document.createElement("td");

    rankTd.textContent = `${idx + 1}位`;
    nameTd.textContent = item ? item.displayName : "---";
    nameTd.className = "ranking-name-cell";
    scoreTd.textContent = item ? formatScore(item.bestScore) : "---";
    scoreTd.className = "num-cell";

    tr.append(rankTd, nameTd, scoreTd);
    dom.rankingBody.appendChild(tr);
  }
}

function renderLevelList() {
  dom.levelList.innerHTML = "";
  const configMap = new Map(levelsConfig.map((cfg) => [cfg.level, cfg]));

  for (let lv = 1; lv <= TOTAL_LEVEL_COUNT; lv += 1) {
    const cfg = configMap.get(lv);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "level-tab";

    if (cfg) {
      button.textContent = formatLevelTitle(cfg);
      if (activeLevelConfig && activeLevelConfig.level === cfg.level) {
        button.classList.add("is-active");
      }
      button.addEventListener("click", () => {
        if (isBusy || (activeSession && activeSession.getStatus() === "running")) {
          return;
        }
        selectLevel(cfg);
      });
    } else {
      button.textContent = `レベル${lv}`;
      button.title = `レベル${lv}（準備中）`;
      button.disabled = true;
      button.classList.add("is-locked");
    }

    dom.levelList.appendChild(button);
  }
}

function resetStageUI(levelCfg) {
  const title = formatLevelTitle(levelCfg);
  dom.activeLevelLabel.textContent = title;
  dom.formulaText.textContent = `=DX_TRAINING("${title}", 制限時間:${levelCfg.timeLimitSec}秒, ${levelCfg.minLength}〜${levelCfg.maxLength}文字)`;
  dom.remainingTimeDisplay.textContent = formatSeconds(levelCfg.timeLimitSec);
  dom.elapsedTimeDisplay.textContent = formatSeconds(0);
  dom.progressText.textContent = `待機中（${levelCfg.minLength}文字〜${levelCfg.maxLength}文字）`;
  renderProgressCells(levelCfg.minLength, levelCfg.maxLength, 0, false);

  dom.questionDisplay.textContent = "「演習開始」または Enter キーを押すと出題されます";
  dom.questionDisplay.classList.add("is-placeholder");
  dom.answerInput.value = "";
  dom.answerInput.disabled = true;
  dom.startBtn.disabled = false;
  dom.startBtn.textContent = "演習開始（Enter）";
  dom.abortBtn.disabled = true;
  dom.resultPanel.hidden = true;

  setFeedback("idle", "母音（a / i / u / e / o）を入力し、Enterキーで確定します。");
  dom.statusBarState.textContent = "準備完了";
  dom.statusBarDetail.textContent = `制限時間 ${formatSeconds(levelCfg.timeLimitSec)}`;
}

function selectLevel(levelCfg) {
  if (activeSession) {
    activeSession.stop();
    activeSession = null;
  }
  activeServerSessionId = null;
  restartCooldownUntilMs = 0;
  activeLevelConfig = levelCfg;
  document.body.dataset.theme = levelCfg.theme || "excel";
  renderLevelList();
  resetStageUI(levelCfg);
}

async function finalizeWithServer({ answers, clientTimeout, localCheatSuspected }) {
  const sessionId = activeServerSessionId;
  activeServerSessionId = null;

  isBusy = true;
  restartCooldownUntilMs = performance.now() + RESTART_COOLDOWN_MS;
  dom.answerInput.disabled = true;
  dom.startBtn.disabled = true;
  dom.startBtn.textContent = "評価を検証・保存中...";
  dom.abortBtn.disabled = true;

  if (!localCheatSuspected) {
    dom.resultPanel.hidden = false;
    dom.resultStatus.textContent = clientTimeout ? "時間切れ" : "検証中";
    dom.resultStatus.dataset.cleared = clientTimeout ? "false" : "true";
    dom.resultElapsed.textContent = "---";
    dom.resultScore.textContent = "---";
    dom.resultNote.textContent = "サーバー側で結果を検証・保存しています...";
  }

  try {
    const serverRes = await finishPlaySession({
      sessionId,
      answers,
      clientTimeout,
    });

    if (!serverRes.ok) {
      if (localCheatSuspected) {
        window.location.replace("./penalty.html");
        return;
      }
      dom.resultPanel.hidden = false;
      dom.resultStatus.textContent = "保存失敗";
      dom.resultStatus.dataset.cleared = "false";
      dom.resultNote.textContent = serverRes.error || "評価の保存に失敗しました。";
      setFeedback("error", serverRes.error || "評価の保存に失敗しました。");
      dom.statusBarState.textContent = "通信エラー";
      return;
    }

    if (serverRes.status === "cheat") {
      // サーバー時計で3秒未満チート検知（ログ記録済み・評価保存なし）
      window.location.replace("./penalty.html");
      return;
    }

    await Promise.all([refreshScoreSummary(), refreshRanking()]);

    const cleared = serverRes.status === "cleared";
    dom.resultPanel.hidden = false;
    dom.resultStatus.textContent = cleared ? "クリア" : "時間切れ";
    dom.resultStatus.dataset.cleared = cleared ? "true" : "false";
    dom.resultElapsed.textContent = formatSeconds(serverRes.elapsedSec);
    dom.resultScore.textContent = `${serverRes.score} 点`;
    dom.elapsedTimeDisplay.textContent = formatSeconds(serverRes.elapsedSec);
    dom.remainingTimeDisplay.textContent = formatSeconds(
      Math.max(0, (activeLevelConfig?.timeLimitSec ?? 40) - serverRes.elapsedSec)
    );
    dom.statusBarState.textContent = cleared ? "完了" : "時間切れ";
    dom.statusBarDetail.textContent = `評価 ${serverRes.score} 点`;

    if (cleared) {
      setFeedback("success", "全問正解です。演習を完了しました。");
      const bestNote = serverRes.isNewBest ? " / 最高評価を更新しました。" : "";
      dom.resultNote.textContent = `計算対象秒数：${serverRes.flooredSec}秒（小数点以下切り捨て・サーバー計測）${bestNote}`;
    } else {
      setFeedback("timeout", "時間切れです。入力を終了します。");
      dom.resultNote.textContent = "制限時間（40.00秒）を超過したため評価は0点です。";
    }
  } catch (err) {
    console.error("finalizeWithServer error:", err);
    if (localCheatSuspected) {
      window.location.replace("./penalty.html");
      return;
    }
    dom.resultPanel.hidden = false;
    dom.resultNote.textContent = "評価の保存中に通信エラーが発生しました。";
  } finally {
    isBusy = false;
    dom.startBtn.disabled = false;
    dom.startBtn.textContent = "もう一度演習する（Enter）";
  }
}

async function startActiveLevel() {
  if (!activeLevelConfig || isBusy) return;

  if (performance.now() < restartCooldownUntilMs) {
    setFeedback("error", "クールダウンちう");
    return;
  }

  if (activeLevelConfig.mode !== "mode1") {
    setFeedback("error", "このレベルは現在準備中です。");
    return;
  }

  if (activeSession) {
    activeSession.stop();
    activeSession = null;
  }

  isBusy = true;
  dom.resultPanel.hidden = true;
  dom.startBtn.disabled = true;
  dom.startBtn.textContent = "準備中...";
  dom.abortBtn.disabled = true;
  dom.answerInput.disabled = true;
  dom.statusBarState.textContent = "開始準備中...";
  setFeedback("idle", "サーバーから出題データを取得しています...");

  const started = await startPlaySession(activeLevelConfig.level);
  isBusy = false;

  if (!started.ok) {
    dom.startBtn.disabled = false;
    dom.startBtn.textContent = "演習開始（Enter）";
    dom.statusBarState.textContent = "通信エラー";
    setFeedback("error", started.error || "開始準備に失敗しました。再度お試しください。");
    return;
  }

  activeServerSessionId = started.sessionId;
  restartCooldownUntilMs = 0;

  dom.questionDisplay.classList.remove("is-placeholder");
  dom.answerInput.disabled = false;
  dom.answerInput.value = "";
  dom.startBtn.disabled = true;
  dom.abortBtn.disabled = false;
  dom.statusBarState.textContent = "演習中";

  const sessionConfig = {
    ...activeLevelConfig,
    timeLimitSec: started.timeLimitSec || activeLevelConfig.timeLimitSec,
    presetQuestions: started.questions,
  };

  activeSession = createMode1Session(sessionConfig, {
    onStateChange(state) {
      dom.questionDisplay.textContent = state.question;
      dom.progressText.textContent = `${state.currentLength}文字（${state.stepIndex} / ${state.totalSteps}）`;
      renderProgressCells(
        state.minLength,
        state.maxLength,
        state.currentLength,
        state.status === "finished" && state.feedbackType === "success"
      );

      if (state.clearInput) {
        dom.answerInput.value = "";
      }
      if (state.feedbackMessage) {
        setFeedback(state.feedbackType, state.feedbackMessage);
      }
      if (state.status === "running") {
        dom.statusBarDetail.textContent = `現在 ${state.currentLength}文字 入力中`;
        dom.answerInput.focus();
      }
    },
    onTimerTick({ elapsedSec, remainingSec }) {
      dom.elapsedTimeDisplay.textContent = formatSeconds(elapsedSec);
      dom.remainingTimeDisplay.textContent = formatSeconds(remainingSec);
    },
    async onCheatDetected(info) {
      // 3秒未満の疑いでもサーバー時計で最終判定＆監査ログ記録を行う
      await finalizeWithServer({
        answers: info.answers,
        clientTimeout: false,
        localCheatSuspected: true,
      });
    },
    async onFinish(result) {
      await finalizeWithServer({
        answers: result.answers,
        clientTimeout: !result.cleared,
        localCheatSuspected: false,
      });
    },
  });

  activeSession.start();
  dom.answerInput.focus();
}

function abortActiveLevel() {
  if (isBusy) return;
  if (activeSession) {
    activeSession.stop();
    activeSession = null;
  }
  if (activeServerSessionId) {
    const idToAbort = activeServerSessionId;
    activeServerSessionId = null;
    abortPlaySession(idToAbort);
  }
  restartCooldownUntilMs = 0;
  if (activeLevelConfig) {
    resetStageUI(activeLevelConfig);
    setFeedback("idle", "演習を中断しました。");
  }
}

function bindInputEvents() {
  dom.answerInput.addEventListener("compositionstart", () => {
    isComposing = true;
  });

  dom.answerInput.addEventListener("compositionend", () => {
    isComposing = false;
    applyLiveVowelDisplay();
  });

  dom.answerInput.addEventListener("input", () => {
    if (isComposing) return;
    applyLiveVowelDisplay();
  });

  dom.answerInput.addEventListener("keydown", (event) => {
    setCapsLockWarning(detectCapsLockState(event));

    if (event.key === "Enter") {
      if (event.isComposing || isComposing || event.keyCode === 229) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (activeSession && activeSession.getStatus() === "running") {
        applyLiveVowelDisplay();
        activeSession.submitAnswer(dom.answerInput.value);
      }
    }
  });

  dom.answerInput.addEventListener("keyup", (event) => {
    setCapsLockWarning(detectCapsLockState(event));
  });

  window.addEventListener("keydown", (event) => {
    setCapsLockWarning(detectCapsLockState(event));

    if (event.key !== "Enter") return;
    if (event.repeat || event.isComposing || isComposing || event.keyCode === 229) {
      return;
    }
    if (isBusy || (activeSession && activeSession.getStatus() === "running")) {
      return;
    }
    if (!activeLevelConfig || dom.startBtn.disabled) {
      return;
    }

    const target = event.target;
    if (target instanceof HTMLElement && target !== dom.startBtn) {
      const interactive = target.closest(
        "button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled)"
      );
      if (interactive) {
        return;
      }
    }

    event.preventDefault();
    startActiveLevel();
  });

  window.addEventListener("keyup", (event) => {
    setCapsLockWarning(detectCapsLockState(event));
  });
}

function applyLiveVowelDisplay() {
  const original = dom.answerInput.value;
  const converted = convertVowelRomajiToHiragana(original);
  if (converted !== original) {
    const start = dom.answerInput.selectionStart;
    const end = dom.answerInput.selectionEnd;
    dom.answerInput.value = converted;
    if (typeof start === "number" && typeof end === "number") {
      dom.answerInput.setSelectionRange(start, end);
    }
  }
}

function bindGlobalButtonsOnce() {
  if (eventsBound) return;
  eventsBound = true;

  dom.logoutBtn.addEventListener("click", async () => {
    if (activeSession) activeSession.stop();
    if (activeServerSessionId) {
      abortPlaySession(activeServerSessionId);
      activeServerSessionId = null;
    }
    await logout();
    window.location.href = "./index.html";
  });

  dom.startBtn.addEventListener("click", () => startActiveLevel());
  dom.abortBtn.addEventListener("click", abortActiveLevel);
  dom.retryInitBtn.addEventListener("click", () => init());
  bindInputEvents();
}

async function init() {
  bindGlobalButtonsOnce();

  dom.retryInitBtn.hidden = true;
  dom.retryInitBtn.disabled = true;
  dom.startBtn.disabled = true;
  dom.statusBarState.textContent = "読み込み中...";

  try {
    const authResult = await requireAuthenticatedProfile("./index.html");
    if (!authResult.ok) {
      if (authResult.reason === "network_error") {
        setFeedback(
          "error",
          authResult.error || "通信エラーが発生しました。ネットワーク接続を確認して再試行してください。"
        );
        dom.statusBarState.textContent = "通信エラー";
        dom.retryInitBtn.hidden = false;
        dom.retryInitBtn.disabled = false;
      }
      return;
    }

    currentUser = authResult.profile;
    dom.usernameDisplay.textContent = currentUser.displayName;

    await Promise.all([refreshScoreSummary(), refreshRanking()]);

    const res = await fetch("./data/levels.json", { cache: "no-store" });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = await res.json();
    levelsConfig = Array.isArray(json.levels) ? json.levels : [];

    const level1 = levelsConfig.find((cfg) => cfg.level === 1) || levelsConfig[0];
    if (!level1) {
      setFeedback("error", "有効なレベル設定が見つかりません。");
      dom.statusBarState.textContent = "設定エラー";
      dom.retryInitBtn.hidden = false;
      dom.retryInitBtn.disabled = false;
      return;
    }

    selectLevel(level1);
  } catch (err) {
    console.error("Failed to initialize main screen:", err);
    setFeedback(
      "error",
      "画面の読み込みに失敗しました。ネットワーク接続を確認して「通信を再試行」を押してください。"
    );
    dom.statusBarState.textContent = "通信エラー";
    dom.retryInitBtn.hidden = false;
    dom.retryInitBtn.disabled = false;
  }
}

init();
