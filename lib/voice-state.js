/**
 * lib/voice-state.js — 语音通话状态机核心（纯函数，零浏览器依赖，可单测）
 *
 * 目的：把 call-state.js 里散落在 ~15 个函数中的状态转移集中成一张转移表，
 * 让"非法转移"（边念边录、重复启动、挂断后复活）在结构上不可能发生。
 *
 * 用法：
 *   const vs = require('./lib/voice-state.js');
 *   let s = vs.STATES.IDLE;
 *   const r = vs.next(s, vs.EVENTS.START);
 *   s = r.state;            // 'PROCESSING'
 *   r.effects;              // ['PLAY_GREETING'] — 由浏览器 adapter 解释执行
 *
 * 接口只有一个 next(state, event)，测试和调用方跨同一道 seam。
 * 非法/重复转移返回 { state: 原状态, effects: ['IGNORED'], ignored: true }。
 */

const STATES = {
  IDLE: 'IDLE',             // 空闲：轻触墨迹开始
  LISTENING: 'LISTENING',   // 听：正在录音
  PROCESSING: 'PROCESSING', // 想：ASR / LLM 生成中
  SPEAKING: 'SPEAKING',     // 说：TTS 播放中
};

const EVENTS = {
  START: 'START',                 // 开始通话（仅 IDLE 有效）
  HANGUP: 'HANGUP',               // 挂断（任何状态有效）
  GREETING_READY: 'GREETING_READY',   // 问候语生成完毕
  GREETING_FAILED: 'GREETING_FAILED', // 问候语生成失败（走兜底）
  TTS_DONE: 'TTS_DONE',           // 当前回答/问候播完
  USER_SPOKE: 'USER_SPOKE',       // 打断：用户开口
  RECORD_STOP: 'RECORD_STOP',     // 一段录音结束
  ASR_OK: 'ASR_OK',               // ASR 识别出有效文本
  ASR_EMPTY: 'ASR_EMPTY',         // ASR 无有效文本
  ASR_ERROR: 'ASR_ERROR',         // ASR 失败
  STREAM_START: 'STREAM_START',   // LLM 回答开始流式返回
  PROACTIVE: 'PROACTIVE',         // 沉默超时，主动搭话
  PROACTIVE_READY: 'PROACTIVE_READY', // 主动话术生成完毕
  LISTEN_AGAIN: 'LISTEN_AGAIN',   // 主动话术为空/失败，回到倾听
};

const EFFECTS = {
  IGNORED: 'IGNORED',                 // 非法/重复转移，什么都不做
  PLAY_GREETING: 'PLAY_GREETING',     // 生成并播放问候语
  PLAY_TTS: 'PLAY_TTS',               // 把文本推入 TTS 队列开始播放
  STOP_SPEAKING: 'STOP_SPEAKING',     // 停当前音频 + 清队列
  START_LISTENING: 'START_LISTENING', // 开始录音（adapter 内先兜底停音频）
  SEND_TO_ASR: 'SEND_TO_ASR',         // 把录音发去识别
  SEND_VOICE_MESSAGE: 'SEND_VOICE_MESSAGE', // 把识别文本发给 LLM
  SEND_PROACTIVE: 'SEND_PROACTIVE',   // 生成主动话术
  CLEAR_SUBTITLE: 'CLEAR_SUBTITLE',   // 清空字幕
  SHOW_ASR_ERROR: 'SHOW_ASR_ERROR',   // 显示"没听清"
  STOP_ALL: 'STOP_ALL',               // 全停：录音/TTS/定时器/摄像头
};

// ── 转移表：state + event → { state, effects } ──
// 不存在的事件 = 非法转移 → IGNORED（竞态在结构上消失）
const TABLE = {
  IDLE: {
    START: { state: STATES.PROCESSING, effects: [EFFECTS.PLAY_GREETING] },
    HANGUP: { state: STATES.IDLE, effects: [] },
  },
  PROCESSING: {
    GREETING_READY: { state: STATES.SPEAKING, effects: [EFFECTS.PLAY_TTS] },
    GREETING_FAILED: { state: STATES.SPEAKING, effects: [EFFECTS.PLAY_TTS] },
    ASR_OK: { state: STATES.PROCESSING, effects: [EFFECTS.SEND_VOICE_MESSAGE] },
    ASR_EMPTY: { state: STATES.LISTENING, effects: [EFFECTS.CLEAR_SUBTITLE] },
    ASR_ERROR: { state: STATES.LISTENING, effects: [EFFECTS.SHOW_ASR_ERROR] },
    STREAM_START: { state: STATES.SPEAKING, effects: [EFFECTS.PLAY_TTS] },
    PROACTIVE_READY: { state: STATES.SPEAKING, effects: [EFFECTS.PLAY_TTS] },
    LISTEN_AGAIN: { state: STATES.LISTENING, effects: [EFFECTS.START_LISTENING] },
    HANGUP: { state: STATES.IDLE, effects: [EFFECTS.STOP_ALL] },
  },
  SPEAKING: {
    TTS_DONE: { state: STATES.LISTENING, effects: [EFFECTS.START_LISTENING] },
    USER_SPOKE: { state: STATES.LISTENING, effects: [EFFECTS.STOP_SPEAKING, EFFECTS.START_LISTENING] },
    HANGUP: { state: STATES.IDLE, effects: [EFFECTS.STOP_ALL] },
  },
  LISTENING: {
    RECORD_STOP: { state: STATES.PROCESSING, effects: [EFFECTS.SEND_TO_ASR] },
    PROACTIVE: { state: STATES.PROCESSING, effects: [EFFECTS.SEND_PROACTIVE] },
    HANGUP: { state: STATES.IDLE, effects: [EFFECTS.STOP_ALL] },
  },
};

/**
 * 状态机一步。
 * @param {string} state - 当前状态（STATES 的键）
 * @param {string} event - 事件（EVENTS 的键）
 * @returns {{ state: string, effects: string[], ignored?: boolean }}
 */
function next(state, event) {
  const s = TABLE[state] || {};
  const t = s[event];
  if (!t) return { state, effects: [EFFECTS.IGNORED], ignored: true };
  return { state: t.state, effects: t.effects.slice() };
}

/** 某状态+事件是否合法（调试/日志用） */
function isLegal(state, event) {
  return Boolean((TABLE[state] || {})[event]);
}

module.exports = { STATES, EVENTS, EFFECTS, TABLE, next, isLegal };
