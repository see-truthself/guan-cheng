// lib/state.js — 轻量状态机
// 职责：aff/trust/stage 数值状态读写 + 每轮更新

const fs = require('fs');
const path = require('path');

const STATE_FILE = 'state.json';
const STATE_PATH = path.join(__dirname, '..', 'data', STATE_FILE);

const DEFAULT_STATE = {
  aff: 0,
  trust: 50,
  stage: 'STRANGER',
  lastActive: new Date().toISOString(),
  totalTurns: 0,
  consecutivePositiveTurns: 0,
  turnsSinceLastNegative: 0,
};

function loadState() {
  try {
    if (!fs.existsSync(STATE_PATH)) return { ...DEFAULT_STATE };
    const raw = JSON.parse(fs.readFileSync(STATE_PATH, 'utf-8'));
    return { ...DEFAULT_STATE, ...raw };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

function saveState(state) {
  try {
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
  } catch (e) {
    console.error('状态保存失败:', e.message);
  }
}

// 简单关键词情感检测
function detectSentiment(text) {
  const lower = text.toLowerCase();
  const positive = /谢谢|开心|喜欢|好|棒|爱|感动|温暖|舒服|放心|信任|认同|赞成|哈哈|嘿嘿|嘿|真好|不错|可以|行|嗯|对|确实|同意|采纳|采纳|采纳/.test(lower);
  const negative = /烦|讨厌|生气|闭嘴|滚|哼|不爽|难受|失望|难过|担心|害怕|焦虑|紧张|压力|累|疲惫|不行|不要|别|拒绝|否定|反对|质疑|怀疑/.test(lower);
  const vulnerable = /难受|想哭|压力|焦虑|抑郁|孤独|寂寞|迷茫|困惑|不知所措|撑不住|好累|心累|情绪|崩溃|失望|绝望/.test(lower);
  const apology = /对不起|抱歉|不好意思|是我的错|我错了|失礼|得罪/.test(lower);

  if (apology) return 'apology';
  if (vulnerable) return 'vulnerable';
  if (negative) return 'negative';
  if (positive) return 'positive';
  return 'neutral';
}

function updateState(state, userText, assistantText) {
  const sentiment = detectSentiment(userText);
  let affDelta = 0;
  let trustDelta = 0;

  switch (sentiment) {
    case 'positive':
      affDelta = 3;
      trustDelta = 2;
      break;
    case 'negative':
      affDelta = -4;
      trustDelta = -2;
      break;
    case 'vulnerable':
      affDelta = 5;
      trustDelta = 3;
      break;
    case 'apology':
      affDelta = 2;
      trustDelta = 4;
      break;
    default:
      affDelta = 0.5;
      trustDelta = 0.3;
  }

  // 连续正面计数
  if (sentiment === 'positive' || sentiment === 'vulnerable' || sentiment === 'apology') {
    state.consecutivePositiveTurns += 1;
    state.turnsSinceLastNegative = 0;
  } else if (sentiment === 'negative') {
    state.consecutivePositiveTurns = 0;
    state.turnsSinceLastNegative += 1;
  } else {
    state.turnsSinceLastNegative += 1;
  }

  state.aff = Math.max(-100, Math.min(100, state.aff + affDelta));
  state.trust = Math.max(0, Math.min(100, state.trust + trustDelta));
  state.totalTurns += 1;

  // 阶段演化
  if (state.trust >= 70 && state.consecutivePositiveTurns >= 10) {
    state.stage = 'INTIMATE';
  } else if (state.trust >= 30) {
    state.stage = 'FAMILIAR';
  } else {
    state.stage = 'STRANGER';
  }

  state.lastActive = new Date().toISOString();
  return state;
}

function formatStateBlock(state) {
  const affDisplay = Math.round((state.aff + 100) / 2);
  const trustDisplay = state.trust;
  const stageMap = { STRANGER: '陌生人', FAMILIAR: '熟络', INTIMATE: '亲密' };
  const stageText = stageMap[state.stage] || state.stage;

  return `【关系状态】信任 ${trustDisplay}/100，亲近度 ${affDisplay}/100，阶段：${stageText}`;
}

module.exports = {
  loadState,
  saveState,
  updateState,
  formatStateBlock,
  detectSentiment,
};
