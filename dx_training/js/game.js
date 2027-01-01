/**
 * DX能力向上システム 全体制御（main.html用）
 */

import { logout, requireAuthenticatedProfile } from "./auth.js?v=20270101g";
import {
  abortPlaySession,
  finishPlaySession,
  getLevelRanking,
  getUserLevelProgress,
  getUserScoreSummary,
  getWorldRanking,
  startPlaySession,
} from "./score.js?v=20270101g";
import {
  convertVowelRomajiToHiragana,
  createMode1Session,
  detectCapsLockState,
} from "./models/model1.js?v=20270101g";
import {
  convertRomajiToHiragana,
  createModel2Session,
} from "./models/model2.js?v=20270101g";

const TOTAL_LEVEL_COUNT = 8;
const RANKING_LIMIT = 5;
const RESTART_COOLDOWN_MS = 5000;

const dom = {
  usernameDisplay: document.getElementById("usernameDisplay"),
  bestScoreDisplay: document.getElementById("bestScoreDisplay"),
  lastScoreDisplay: document.getElementById("lastScoreDisplay"),
  levelRankingHeading: document.getElementById("levelRankingHeading"),
  levelRankingBody: document.getElementById("levelRankingBody"),
  worldRankingBody: document.getElementById("worldRankingBody"),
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

  guideHeading: document.getElementById("guideHeading"),
  guideList: document.getElementById("guideList"),

  statusBarState: document.getElementById("statusBarState"),
  statusBarDetail: document.getElementById("statusBarDetail"),
};

let currentUser = null;
let levelsConfig = [];
let activeLevelConfig = null;
let activeSession = null;
let activeServerSessionId = null;
let userLevelBestMap = {};
let userClearedLevels = new Set();
let model2StepResults = [];
let isComposing = false;
let isBusy = false;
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

function formatLevelTitle(levelCfg) {
  if (levelCfg.name) {
    return `レベル${levelCfg.level}：${levelCfg.name}`;
  }
  return `レベル${levelCfg.level}`;
}

function getLevelConfig(levelNum) {
  return levelsConfig.find((cfg) => cfg.level === levelNum) || null;
}

function isLevelUnlocked(levelCfg) {
  if (!levelCfg) return false;
  if (levelCfg.unlockedByDefault || levelCfg.level === 1) return true;
  const prevLv = levelCfg.level - 1;
  if (userClearedLevels.has(prevLv)) return true;
  const prevCfg = getLevelConfig(prevLv);
  const prevBest = userLevelBestMap[prevLv];
  if (prevCfg && typeof prevBest === "number" && prevBest >= Number(prevCfg.unlockScore ?? 0)) {
    return true;
  }
  return false;
}

function renderProgressCellsModel1(minLength, maxLength, currentLength, completedAll = false) {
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

function renderProgressCellsModel2(totalQuestions, currentIndex, results) {
  dom.progressCells.innerHTML = "";
  for (let idx = 0; idx < totalQuestions; idx += 1) {
    const cell = document.createElement("div");
    cell.className = "step-cell";
    cell.textContent = `${idx + 1}`;
    const res = results[idx];
    if (res === "ok") {
      cell.classList.add("is-done");
    } else if (res === "ng") {
      cell.classList.add("is-wrong");
    } else if (idx === currentIndex) {
      cell.classList.add("is-current");
    }
    dom.progressCells.appendChild(cell);
  }
}

function renderQuestionPrompt(questionData) {
  dom.questionDisplay.innerHTML = "";
  if (typeof questionData === "string") {
    dom.questionDisplay.textContent = questionData;
    return;
  }
  if (!questionData || typeof questionData !== "object") {
    dom.questionDisplay.textContent = "";
    return;
  }

  const readingRow = document.createElement("div");
  readingRow.className = "question-reading-row";

  if (questionData.category) {
    const catSpan = document.createElement("span");
    catSpan.className = "question-category";
    catSpan.textContent = questionData.category;
    readingRow.appendChild(catSpan);
  }

  const readingSpan = document.createElement("span");
  readingSpan.className = "question-reading";
  readingSpan.textContent = questionData.reading || "";
  readingRow.appendChild(readingSpan);

  const wordDiv = document.createElement("div");
  wordDiv.className = "question-word";
  wordDiv.textContent = questionData.word || questionData.reading || "";

  dom.questionDisplay.append(readingRow, wordDiv);
}

function renderGuide(levelCfg) {
  dom.guideList.innerHTML = "";
  let items = [];

  if (levelCfg.model === "model1") {
    dom.guideHeading.textContent = `操作手順（${formatLevelTitle(levelCfg)}）`;
    items = [
      "a・i・u・e・o入力でひらがな表示",
      "Enterで回答確定／Backspaceで修正",
      "不正解は同じ問題を再挑戦",
      `2〜8文字すべて正解で完了（${levelCfg.timeLimitSec}秒／${levelCfg.unlockScore}点以上でLv2解放）`,
    ];
  } else {
    dom.guideHeading.textContent = `操作手順（レベル${levelCfg.level}）`;
    const nextLv = levelCfg.level + 1;
    items = [
      "ふりがなをローマ字で入力すると自動でひらがな表示（複数表記対応）",
      "Enterで回答確定／Backspaceで修正（不正解は0点で次の問題へ）",
      `全${levelCfg.questionCount}問・制限時間${levelCfg.timeLimitSec}秒（1問${levelCfg.pointsPerQuestion}点＋クリア時残り時間ボーナス）`,
      `${levelCfg.unlockScore}点以上（満点の8割）獲得でレベル${nextLv}解放`,
    ];
  }

  for (const text of items) {
    const li = document.createElement("li");
    li.textContent = text;
    dom.guideList.appendChild(li);
  }
}

function renderRankingRows(tbodyEl, rankingResult) {
  tbodyEl.innerHTML = "";

  if (!rankingResult.ok) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 3;
    td.className = "ranking-unimplemented";
    td.textContent = rankingResult.message || "読み込み失敗";
    tr.appendChild(td);
    tbodyEl.appendChild(tr);
    return;
  }

  if (rankingResult.items.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 3;
    td.className = "ranking-unimplemented";
    td.textContent = "まだ記録がありません";
    tr.appendChild(td);
    tbodyEl.appendChild(tr);
    return;
  }

  for (let idx = 0; idx < RANKING_LIMIT; idx += 1) {
    const item = rankingResult.items[idx];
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
    tbodyEl.appendChild(tr);
  }
}

async function refreshScoreSummary() {
  const summary = await getUserScoreSummary(currentUser.userId);
  dom.bestScoreDisplay.textContent = formatScore(summary.bestScore);
  dom.lastScoreDisplay.textContent = formatScore(summary.lastScore);
}

async function refreshLevelProgress() {
  const progress = await getUserLevelProgress();
  if (progress.ok) {
    userLevelBestMap = progress.levelBestMap;
    userClearedLevels = new Set(progress.clearedLevels);
  }
}

async function refreshWorldRanking() {
  const ranking = await getWorldRanking(RANKING_LIMIT);
  renderRankingRows(dom.worldRankingBody, ranking);
}

async function refreshLevelRanking(levelNum) {
  dom.levelRankingHeading.textContent = `レベル${levelNum} 上位${RANKING_LIMIT}名`;
  const ranking = await getLevelRanking(levelNum, RANKING_LIMIT);
  renderRankingRows(dom.levelRankingBody, ranking);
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
      const unlocked = isLevelUnlocked(cfg);
      if (unlocked) {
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
        const prevCfg = getLevelConfig(lv - 1);
        const needScore = prevCfg ? prevCfg.unlockScore : 80;
        button.textContent = `🔒 レベル${lv}`;
        button.title = `レベル${lv - 1}で${needScore}点以上獲得すると解放されます`;
        button.disabled = true;
        button.classList.add("is-locked");
      }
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
  dom.remainingTimeDisplay.textContent = formatSeconds(levelCfg.timeLimitSec);
  dom.elapsedTimeDisplay.textContent = formatSeconds(0);

  if (levelCfg.model === "model1") {
    dom.formulaText.textContent = `=DX_TRAINING("${title}", 制限時間:${levelCfg.timeLimitSec}秒, ${levelCfg.minLength}〜${levelCfg.maxLength}文字)`;
    dom.progressText.textContent = `待機中（${levelCfg.minLength}文字〜${levelCfg.maxLength}文字）`;
    renderProgressCellsModel1(levelCfg.minLength, levelCfg.maxLength, 0, false);
    setFeedback("idle", "母音（a / i / u / e / o）を入力し、Enterキーで確定します。");
  } else {
    dom.formulaText.textContent = `=DX_TRAINING("${title}", ${levelCfg.questionCount}問, 制限時間:${levelCfg.timeLimitSec}秒, 解放基準:${levelCfg.unlockScore}点)`;
    dom.progressText.textContent = `待機中（全${levelCfg.questionCount}問）`;
    model2StepResults = [];
    renderProgressCellsModel2(levelCfg.questionCount, -1, []);
    setFeedback("idle", "ふりがなをローマ字で入力し、Enterキーで確定します。");
  }

  dom.questionDisplay.innerHTML = "";
  dom.questionDisplay.textContent = "「演習開始」または Enter キーを押すと出題されます";
  dom.questionDisplay.classList.add("is-placeholder");
  dom.answerInput.value = "";
  dom.answerInput.disabled = true;
  dom.startBtn.disabled = false;
  dom.startBtn.textContent = "演習開始（Enter）";
  dom.abortBtn.disabled = true;
  dom.resultPanel.hidden = true;

  renderGuide(levelCfg);
  dom.statusBarState.textContent = "準備完了";
  dom.statusBarDetail.textContent = `制限時間 ${formatSeconds(levelCfg.timeLimitSec)}`;
}

async function selectLevel(levelCfg) {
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
  await refreshLevelRanking(levelCfg.level);
}

async function finalizeWithServer({
  answers,
  clientTimeout,
  clientElapsedSec,
  localCheatSuspected,
}) {
  const sessionId = activeServerSessionId;
  activeServerSessionId = null;
  const levelCfg = activeLevelConfig;
  const cheatThresholdSec = Number(levelCfg?.cheatThresholdSec ?? (levelCfg?.level === 1 ? 3 : 5));
  const penaltyUrl = `./penalty.html?sec=${encodeURIComponent(String(cheatThresholdSec))}`;
  const nextLvCfg = getLevelConfig(levelCfg.level + 1);
  const wasNextUnlocked = nextLvCfg ? isLevelUnlocked(nextLvCfg) : true;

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
    dom.resultElapsed.textContent = Number.isFinite(clientElapsedSec)
      ? formatSeconds(clientElapsedSec)
      : "---";
    dom.resultScore.textContent = "---";
    dom.resultNote.textContent = "結果を検証・保存しています...";
  }

  try {
    const serverRes = await finishPlaySession({
      sessionId,
      answers,
      clientTimeout,
      clientElapsedSec,
    });

    if (!serverRes.ok) {
      if (localCheatSuspected) {
        window.location.replace(penaltyUrl);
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
      window.location.replace(penaltyUrl);
      return;
    }

    await Promise.all([
      refreshScoreSummary(),
      refreshLevelProgress(),
      refreshWorldRanking(),
      refreshLevelRanking(levelCfg.level),
    ]);
    renderLevelList();

    const isNowNextUnlocked = nextLvCfg ? isLevelUnlocked(nextLvCfg) : false;
    const newlyUnlockedMsg =
      !wasNextUnlocked && isNowNextUnlocked
        ? ` / ★ レベル${nextLvCfg.level}が解放されました！`
        : "";

    const bestNote = serverRes.isNewBest ? " / 最高評価を更新！" : "";
    const cleared = serverRes.status === "cleared" || serverRes.clearedForUnlock;

    dom.resultPanel.hidden = false;
    dom.resultElapsed.textContent = formatSeconds(serverRes.elapsedSec);
    dom.resultScore.textContent = `${serverRes.score} 点`;
    dom.elapsedTimeDisplay.textContent = formatSeconds(serverRes.elapsedSec);
    dom.remainingTimeDisplay.textContent = formatSeconds(
      Math.max(0, (levelCfg.timeLimitSec ?? 40) - serverRes.elapsedSec)
    );
    dom.statusBarDetail.textContent = `評価 ${serverRes.score} 点`;

    if (levelCfg.model === "model1") {
      const m1Timeout = serverRes.status === "timeout";
      const m1Cleared =
        !m1Timeout && (serverRes.clearedForUnlock || serverRes.score >= Number(levelCfg.unlockScore ?? 40));
      const m1StatusLabel = m1Timeout ? "時間切れ" : m1Cleared ? "クリア" : "基準未達";
      dom.resultStatus.textContent = m1StatusLabel;
      dom.resultStatus.dataset.cleared = m1Cleared ? "true" : "false";
      dom.statusBarState.textContent = m1Timeout ? "時間切れ" : m1Cleared ? "クリア" : "基準未達";

      if (m1Cleared) {
        setFeedback("success", "全問正解・クリア基準達成です。演習を完了しました。");
        dom.resultNote.textContent = `計算対象秒数：${serverRes.flooredSec}秒（小数点以下切り捨て）${bestNote}${newlyUnlockedMsg}`;
      } else if (!m1Timeout) {
        setFeedback("error", `完走しましたが、クリア基準（${levelCfg.unlockScore}点以上）に届きませんでした。`);
        dom.resultNote.textContent = `計算対象秒数：${serverRes.flooredSec}秒 / クリア基準 ${levelCfg.unlockScore}点未満${bestNote}`;
      } else {
        setFeedback("timeout", "時間切れです。入力を終了します。");
        dom.resultNote.textContent = "制限時間（40.00秒）を超過したため評価は0点です。";
      }
    } else {
      const isTimeout = serverRes.status === "timeout";
      const statusLabel = isTimeout
        ? cleared
          ? "時間切れ（解放基準達成）"
          : "時間切れ"
        : cleared
          ? "クリア"
          : "基準未達";

      dom.resultStatus.textContent = statusLabel;
      dom.resultStatus.dataset.cleared = cleared ? "true" : "false";
      dom.statusBarState.textContent = statusLabel;

      const correctText =
        serverRes.correctCount !== null && serverRes.totalQuestions !== null
          ? `正解 ${serverRes.correctCount}/${serverRes.totalQuestions}問`
          : "";
      const detailParts = [];
      if (correctText) detailParts.push(correctText);
      if (serverRes.baseScore !== null) {
        detailParts.push(`基本点 ${serverRes.baseScore}点`);
      }
      if (serverRes.timeBonus > 0) {
        detailParts.push(`時間ボーナス +${serverRes.timeBonus}点`);
      } else if (isTimeout) {
        detailParts.push("時間切れのためボーナスなし");
      } else if (!cleared) {
        detailParts.push(`解放基準 ${levelCfg.unlockScore}点未満のためボーナスなし`);
      }

      setFeedback(cleared ? "success" : "error", cleared ? "演習を完了しました。" : "演習が終了しました。");
      dom.resultNote.textContent = `${detailParts.join(" / ")}${bestNote}${newlyUnlockedMsg}`;
    }
  } catch (err) {
    console.error("finalizeWithServer error:", err);
    if (localCheatSuspected) {
      window.location.replace(penaltyUrl);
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

  if (!isLevelUnlocked(activeLevelConfig)) {
    setFeedback("error", "このレベルはまだ解放されていません。");
    return;
  }

  if (activeLevelConfig.model !== "model1" && activeLevelConfig.model !== "model2") {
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
  setFeedback("idle", "出題データを取得しています...");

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

  if (activeLevelConfig.model === "model1") {
    activeSession = createMode1Session(sessionConfig, {
      onStateChange(state) {
        renderQuestionPrompt(state.question);
        dom.progressText.textContent = `${state.currentLength}文字（${state.stepIndex} / ${state.totalSteps}）`;
        renderProgressCellsModel1(
          state.minLength,
          state.maxLength,
          state.currentLength,
          state.status === "finished" && state.feedbackType === "success"
        );

        if (state.clearInput) dom.answerInput.value = "";
        if (state.feedbackMessage) setFeedback(state.feedbackType, state.feedbackMessage);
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
        await finalizeWithServer({
          answers: info.answers,
          clientTimeout: false,
          clientElapsedSec: info.elapsedSec,
          localCheatSuspected: true,
        });
      },
      async onFinish(result) {
        await finalizeWithServer({
          answers: result.answers,
          clientTimeout: !result.cleared,
          clientElapsedSec: result.elapsedSec,
          localCheatSuspected: false,
        });
      },
    });
  } else {
    model2StepResults = [];
    let prevCorrect = 0;
    let prevWrong = 0;

    activeSession = createModel2Session(sessionConfig, {
      onStateChange(state) {
        if (state.correctCount > prevCorrect) {
          model2StepResults.push("ok");
          prevCorrect = state.correctCount;
        } else if (state.wrongCount > prevWrong) {
          model2StepResults.push("ng");
          prevWrong = state.wrongCount;
        }

        if (state.question) {
          renderQuestionPrompt(state.question);
        }
        const dispIdx = Math.min(state.currentIndex + 1, state.totalQuestions);
        dom.progressText.textContent = `${dispIdx} / ${state.totalQuestions}問（正解 ${state.correctCount}）`;
        renderProgressCellsModel2(
          state.totalQuestions,
          state.status === "running" ? state.currentIndex : -1,
          model2StepResults
        );

        if (state.clearInput) dom.answerInput.value = "";
        if (state.feedbackMessage) setFeedback(state.feedbackType, state.feedbackMessage);
        if (state.status === "running") {
          dom.statusBarDetail.textContent = `${dispIdx} / ${state.totalQuestions}問 入力中`;
          dom.answerInput.focus();
        }
      },
      onTimerTick({ elapsedSec, remainingSec }) {
        dom.elapsedTimeDisplay.textContent = formatSeconds(elapsedSec);
        dom.remainingTimeDisplay.textContent = formatSeconds(remainingSec);
      },
      async onCheatDetected(info) {
        await finalizeWithServer({
          answers: info.answers,
          clientTimeout: false,
          clientElapsedSec: info.elapsedSec,
          localCheatSuspected: true,
        });
      },
      async onFinish(result) {
        await finalizeWithServer({
          answers: result.answers,
          clientTimeout: Boolean(result.timedOut),
          clientElapsedSec: result.elapsedSec,
          localCheatSuspected: false,
        });
      },
    });
  }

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

function applyLiveInputConversion() {
  const original = dom.answerInput.value;
  const isModel1 = !activeLevelConfig || activeLevelConfig.model === "model1";
  const convert = (txt) =>
    isModel1 ? convertVowelRomajiToHiragana(txt) : convertRomajiToHiragana(txt, { finalize: false });

  const converted = convert(original);
  if (converted !== original) {
    const start = dom.answerInput.selectionStart;
    const end = dom.answerInput.selectionEnd;
    const newStart = typeof start === "number" ? convert(original.slice(0, start)).length : null;
    const newEnd = typeof end === "number" ? convert(original.slice(0, end)).length : null;

    dom.answerInput.value = converted;
    if (typeof newStart === "number" && typeof newEnd === "number") {
      dom.answerInput.setSelectionRange(newStart, newEnd);
    }
  }
}

function bindInputEvents() {
  dom.answerInput.addEventListener("compositionstart", () => {
    isComposing = true;
  });

  dom.answerInput.addEventListener("compositionend", () => {
    isComposing = false;
    applyLiveInputConversion();
  });

  dom.answerInput.addEventListener("input", () => {
    if (isComposing) return;
    applyLiveInputConversion();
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
        applyLiveInputConversion();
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

    const [res] = await Promise.all([
      fetch("./data/levels.json", { cache: "no-store" }),
      refreshScoreSummary(),
      refreshLevelProgress(),
      refreshWorldRanking(),
    ]);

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

    await selectLevel(level1);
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
