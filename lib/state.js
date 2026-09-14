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

// 异步孪生（Web 主链/postRound 用，不阻塞事件循环）
async function saveStateAsync(state) {
  try {
    await fs.promises.mkdir(path.dirname(STATE_PATH), { recursive: true });
    await fs.promises.writeFile(STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
  } catch (e) {
    console.error('状态保存失败:', e.message);
  }
}

// 【已废弃 2026-09-05】情绪解析统一归 heart（唯一情绪源）——state 只消费信号，不再自判。
// 保留导出仅为兼容，勿新增使用。旧词表误伤大户（"别/不要"扣分、"嗯/对"加分）已随迁移终结。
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

// heart 情绪信号 → 关系账本增量的唯一映射表（账房只翻译，不解释）
// warm：温暖/感谢 → 亲近+3 信任+2；heavy/crisis/anxious：袒露脆弱 → 亲近+5 信任+3
// （把脆弱交给你本身就是信任）；fierce：激昂 → 不动账本；null：平静闲聊的微小自然增长
const EMOTION_TO_DELTA = {
  warm:     { aff: 3, trust: 2, positive: true },
  heavy:    { aff: 5, trust: 3, positive: true },
  crisis:   { aff: 5, trust: 3, positive: true },
  anxious:  { aff: 3, trust: 2, positive: true },
  fierce:   { aff: 0, trust: 0, positive: false },
};

function updateState(state, userText, assistantText, emotionSignal = null) {
  const delta = EMOTION_TO_DELTA[emotionSignal?.type] || { aff: 0.5, trust: 0.3, positive: false };
  const affDelta = delta.aff;
  const trustDelta = delta.trust;

  // 连续正面计数（heart 无"负面攻击"类型：好朋友可以怼可以抬杠，吵架不扣信任——人设如此）
  if (delta.positive) {
    state.consecutivePositiveTurns += 1;
    state.turnsSinceLastNegative = 0;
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
  saveStateAsync,
  updateState,
  formatStateBlock,
  detectSentiment,
};
