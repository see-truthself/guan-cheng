/**
 * lib/rhythm.js — 回合感知引擎：心+时间+回合序列 → 听/说/嗯 + 停顿时长
 *
 * 依赖关系：心 → 节奏 ← 时间。节奏是执行层。
 *
 * 与前端 public/js/rhythm.js 的分工：
 *   - 前端 rhythm.js：通话沉默 → 该不该主动搭话（时间触发）
 *   - 本模块：每轮回复 → 该听/说/嗯 + 停顿时长 + promptHint（回合感知）
 *
 * 纯逻辑，零副作用，可单测。
 *
 * 用法：
 *   const { analyzeRhythm, ACTIONS } = require('./lib/rhythm.js');
 *   const result = analyzeRhythm(messages, heart.getState(), timeSense.period());
 *   // result = { action: 'say'|'ack'|'listen', pauseMs, promptHint, reason }
 */

'use strict';

// ===== 动作 =====
const ACTIONS = Object.freeze({
  SAY: 'say',         // 正常回复
  ACK: 'ack',         // 极简回应（一两字）
  LISTEN: 'listen',   // 沉默，不调 LLM
});

// ===== 消息类型 =====
const MSG_TYPES = Object.freeze({
  QUESTION: 'question',   // 提问，期待回应
  HEAVY: 'heavy',         // 沉重情绪
  ACK: 'ack',             // 纯应答/感叹
  LIGHT: 'light',         // 短且无实质
  NORMAL: 'normal',       // 普通陈述
});

// ===== 回复强度（上一轮观澄的回复类型）=====
const REPLY_TYPES = Object.freeze({
  FULL: 'full',       // 正常长回复
  MINIMAL: 'minimal', // 短回复
  SILENCE: 'silence', // 沉默
});

// ===== 检测：纯应答词 =====
const ACK_PATTERN = /^(嗯+|好|行|对|ok|mhm|yeah|嗯嗯|是|嗯哼|哦|噢|哎|唉|好吧|是的|没错|right|sure|ya|yep|aye|mm)[。.！!？?~～…]*$/i;

// ===== 检测：提问 =====
const QUESTION_PATTERN = /[？?]$|吗|呢|吧|么|怎么|什么|为什么|为啥|哪|谁|几|多少|能不能|可以吗|how|what|why|when|where|who|which|can you|could you|do you|is it|are you|will you/;

// ===== 检测：浓情绪 =====
const HEAVY_PATTERN = /(崩溃|绝望|无助|窒息|活不下去|难过|委屈|压抑|心累|孤独|难受|焦虑|害怕|怕|痛|哭|累死了|烦死了|不开心|丧|崩溃了|受不了|扛不住)/;

// ===== 检测：句末标点 =====
const SENTENCE_END = /[。！？!?…~]$/;

// ===== 检测：连接词结尾（话没说完）=====
const CONTINUATION_END = /(然后|还有|就是|而且|但是|不过|所以|因为|或者|另外|对了|话说|那个|这个|嗯|呃|然后呢|然后啊)$/;


/**
 * 分类单条消息的类型。
 * @param {string} text
 * @param {object} [heartState] 心状态（可选，辅助判断 heavy）
 * @returns {string} MSG_TYPES 的值
 */
function classifyMessage(text, heartState) {
  if (!text || typeof text !== 'string') return MSG_TYPES.LIGHT;
  const t = text.trim();
  if (!t) return MSG_TYPES.LIGHT;

  // 纯应答词
  if (ACK_PATTERN.test(t)) return MSG_TYPES.ACK;

  // 提问
  if (QUESTION_PATTERN.test(t)) return MSG_TYPES.QUESTION;

  // 浓情绪（文本 + 心状态双重判断）
  const textHeavy = HEAVY_PATTERN.test(t);
  const heartHeavy = heartState && (heartState.type === 'heavy' || heartState.type === 'crisis' || heartState.type === 'anxious');
  if (textHeavy || (heartHeavy && heartState.score > 70)) return MSG_TYPES.HEAVY;

  // 短且无实质（中文信息密度高，5字以下且无句末标点才算 light）
  if (t.length < 5 && !SENTENCE_END.test(t)) return MSG_TYPES.LIGHT;

  return MSG_TYPES.NORMAL;
}

/**
 * 判断话是否没说完。
 * 中文很多句子不带句末标点但话说完了——只在有明确连接词结尾时判"没说完"。
 */
function isIncomplete(text) {
  if (!text) return false;
  const t = String(text).trim();
  if (t.length < 4) return false;
  if (CONTINUATION_END.test(t)) return true;
  return false;
}

/**
 * 从 messages 数组拆出回合序列。
 * 每回合: { speaker: 'user'|'assistant', length, type, text }
 *
 * @param {Array} messages OpenAI 格式消息数组
 * @param {object} [heartState] 心状态
 * @param {number} [maxTurns=10] 最多看多少条
 * @returns {Array} 回合序列
 */
function extractTurns(messages, heartState, maxTurns = 10) {
  if (!messages || !Array.isArray(messages)) return [];
  const recent = messages.slice(-maxTurns);

  return recent.map(msg => ({
    speaker: msg.role === 'user' ? 'user' : 'assistant',
    length: (msg.content || '').length,
    type: msg.role === 'user' ? classifyMessage(msg.content, heartState) : MSG_TYPES.NORMAL,
    text: (msg.content || '').trim(),
  }));
}

/**
 * 估算观澄上一轮的回复强度。
 * @param {Array} turns 回合序列
 * @returns {string} REPLY_TYPES 的值
 */
function lastReplyType(turns) {
  // 找最近一条 assistant 的回合
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i].speaker === 'assistant') {
      const len = turns[i].length;
      if (len === 0) return REPLY_TYPES.SILENCE;
      if (len < 10) return REPLY_TYPES.MINIMAL;
      return REPLY_TYPES.FULL;
    }
  }
  return REPLY_TYPES.SILENCE; // 没有观澄的回复 → 视为沉默
}

/**
 * 计算连续用户短消息数（从尾部往前数）。
 */
function consecutiveUserCount(turns) {
  let count = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i].speaker === 'user') count++;
    else break;
  }
  return count;
}

/**
 * 计算基础停顿时长（ms）。
 * @param {string} moment 时刻类型
 * @returns {number}
 */
function basePauseMs(moment) {
  const ranges = {
    question:  [800, 1500],
    heavy:     [2000, 3500],
    normal:    [500, 1200],
    light:     [300, 800],
    ack:       [0, 300],
    cooling:   [1000, 2000],
  };
  const [min, max] = ranges[moment] || ranges.normal;
  return min + Math.random() * (max - min);
}

/**
 * 心时修正：调整 pauseMs。
 * @param {number} pauseMs
 * @param {object} heartState { type, score }
 * @param {object} timeContext { period, ... }
 * @returns {number} 修正后的 pauseMs
 */
function applyModifiers(pauseMs, heartState, timeContext) {
  let ms = pauseMs;

  // 心状态修正
  if (heartState) {
    const t = heartState.type;
    const s = heartState.score || 50;
    if (t === 'heavy' || t === 'crisis') {
      ms *= 1.5;  // 心重 → 给更多空间
    } else if (t === 'anxious') {
      ms *= 1.2;  // 焦虑 → 稍慢
    } else if (t === 'fierce') {
      ms *= 0.7;  // 激昂 → 快回
    } else if (t === 'warm' && s > 60) {
      ms *= 0.9;  // 温暖活跃 → 稍快
    }
  }

  // 时间修正
  if (timeContext) {
    if (timeContext.period === '深夜') {
      ms *= 1.3;  // 深夜放慢
    } else if (timeContext.period === '凌晨') {
      ms *= 1.1;  // 清晨稍慢
    }
    // 重逢（通过特殊日期或可扩展）暂不在此处判断，
    // 由调用方传入 timeContext.isReunion 时修正
    if (timeContext.isReunion) {
      ms *= 0.8;  // 重逢热络，快回
    }
  }

  // 随机抖动 ±20%
  const jitter = 1 + (Math.random() * 0.4 - 0.2);
  ms *= jitter;

  return Math.round(Math.max(0, ms));
}

/**
 * 核心决策：回合感知 + 心时喂参 → 动作 + 停顿 + 提示。
 *
 * @param {Array} messages OpenAI 格式消息数组
 * @param {object} heartState { type, score, lastInteraction }（来自 heart.getState()）
 * @param {object} timeContext { period, hour, isWeekend, isReunion? }（来自 time.period() + 扩展）
 * @returns {{ action: string, pauseMs: number, promptHint: string, reason: string }}
 */
function analyzeRhythm(messages, heartState, timeContext) {
  // 1. 拆回合
  const turns = extractTurns(messages, heartState);
  if (turns.length === 0) {
    return { action: ACTIONS.LISTEN, pauseMs: 0, promptHint: '', reason: 'empty_conversation' };
  }

  // 2. 当前（最后一条）回合
  const current = turns[turns.length - 1];

  // 非用户消息（观澄刚说的）→ 不决策，由前端沉默检测管
  if (current.speaker !== 'user') {
    return { action: ACTIONS.LISTEN, pauseMs: 0, promptHint: '', reason: 'not_user_turn' };
  }

  // 3. 话没说完 → 听
  if (isIncomplete(current.text)) {
    return { action: ACTIONS.LISTEN, pauseMs: 0, promptHint: '', reason: 'incomplete_sentence' };
  }

  // 4. 分类当前消息
  const msgType = current.type;
  const prevReply = lastReplyType(turns);
  const consecutive = consecutiveUserCount(turns);

  // 5. 回合序列 → 判断时刻

  // 他嗯了/应答了
  if (msgType === MSG_TYPES.ACK) {
    // 我刚长篇大论 → 他收到了，该我听
    if (prevReply === REPLY_TYPES.FULL) {
      return { action: ACTIONS.LISTEN, pauseMs: 0, promptHint: '', reason: 'ack_after_full' };
    }
    // 我还没说话（沉默）→ 他嗯了一声没语境 → 不用回
    if (prevReply === REPLY_TYPES.SILENCE) {
      return { action: ACTIONS.LISTEN, pauseMs: 0, promptHint: '', reason: 'ack_no_context' };
    }
    // 我刚极简回复 → 他在等我展开 → 极简
    if (prevReply === REPLY_TYPES.MINIMAL) {
      const pause = applyModifiers(basePauseMs('light'), heartState, timeContext);
      return { action: ACTIONS.ACK, pauseMs: pause, promptHint: '极简', reason: 'ack_awaiting_response' };
    }
    // 连续 ack >= 3 → 对话降温
    if (consecutive >= 3) {
      return { action: ACTIONS.LISTEN, pauseMs: 0, promptHint: '降温', reason: 'cooling_down' };
    }
    // 默认：收到，听
    return { action: ACTIONS.LISTEN, pauseMs: 0, promptHint: '', reason: 'ack_received' };
  }

  // 他问了 → 说（有问必答）
  if (msgType === MSG_TYPES.QUESTION) {
    const pause = applyModifiers(basePauseMs('question'), heartState, timeContext);
    return { action: ACTIONS.SAY, pauseMs: pause, promptHint: '', reason: 'question_expects_reply' };
  }

  // 他说了重的 → 说，但停顿长（先接住再开口）
  if (msgType === MSG_TYPES.HEAVY) {
    const pause = applyModifiers(basePauseMs('heavy'), heartState, timeContext);
    return { action: ACTIONS.SAY, pauseMs: pause, promptHint: '', reason: 'heavy_needs_response' };
  }

  // 对话降温：连续短回合 >= 3
  if (consecutive >= 3 && (msgType === MSG_TYPES.LIGHT || msgType === MSG_TYPES.NORMAL) && current.length < 20) {
    const pause = applyModifiers(basePauseMs('cooling'), heartState, timeContext);
    return { action: ACTIONS.ACK, pauseMs: pause, promptHint: '降温', reason: 'cooling_down' };
  }

  // 普通消息
  if (msgType === MSG_TYPES.NORMAL) {
    // 我刚 full → 正常交流，继续说
    if (prevReply === REPLY_TYPES.FULL) {
      const pause = applyModifiers(basePauseMs('normal'), heartState, timeContext);
      return { action: ACTIONS.SAY, pauseMs: pause, promptHint: '', reason: 'normal_exchange' };
    }
    // 我刚沉默/极简 → 轮到我了
    if (prevReply === REPLY_TYPES.SILENCE || prevReply === REPLY_TYPES.MINIMAL) {
      const pause = applyModifiers(basePauseMs('normal'), heartState, timeContext);
      return { action: ACTIONS.SAY, pauseMs: pause, promptHint: '', reason: 'my_turn' };
    }
    // 默认
    const pause = applyModifiers(basePauseMs('normal'), heartState, timeContext);
    return { action: ACTIONS.SAY, pauseMs: pause, promptHint: '', reason: 'normal' };
  }

  // 短且无实质（light）
  if (msgType === MSG_TYPES.LIGHT) {
    // 我刚 full → 听
    if (prevReply === REPLY_TYPES.FULL) {
      return { action: ACTIONS.LISTEN, pauseMs: 0, promptHint: '', reason: 'light_after_full' };
    }
    // 否则极简回应
    const pause = applyModifiers(basePauseMs('light'), heartState, timeContext);
    return { action: ACTIONS.ACK, pauseMs: pause, promptHint: '极简', reason: 'light_ack' };
  }

  // 兜底
  const pause = applyModifiers(basePauseMs('normal'), heartState, timeContext);
  return { action: ACTIONS.SAY, pauseMs: pause, promptHint: '', reason: 'fallback' };
}

module.exports = {
  ACTIONS,
  MSG_TYPES,
  REPLY_TYPES,
  classifyMessage,
  isIncomplete,
  extractTurns,
  lastReplyType,
  consecutiveUserCount,
  basePauseMs,
  applyModifiers,
  analyzeRhythm,
};
