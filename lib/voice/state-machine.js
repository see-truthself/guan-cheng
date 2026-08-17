/**
 * lib/voice/state-machine.js — 通话状态机核心（纯逻辑，零浏览器依赖，可单测）
 *
 * 参照 Ackem「编排器决定、系统执行」原则：
 * 这里只做决策，不做副作用。每个转移返回 { state, effects }，
 * 浏览器 adapter（public/js/voice/*）负责把 effects 变成真实的 Audio/fetch/DOM 操作。
 *
 * 对应 call-state.js 里 setCallState / startListening / interruptForUser /
 * hangup / startSilenceTimer 等散落转移规则的集中化。
 *
 * 用法：
 *   const { createMachine } = require('./lib/voice/state-machine.js');
 *   const m = createMachine();
 *   const { state, effects } = m.next({ type: 'CALL_STARTED' });
 */

// ===== 状态 =====
const STATES = Object.freeze({
  IDLE: 'IDLE',
  LISTENING: 'LISTENING',
  PROCESSING: 'PROCESSING',
  SPEAKING: 'SPEAKING',
});

// ===== 事件类型 =====
const EVENTS = Object.freeze({
  CALL_STARTED: 'CALL_STARTED',
  CALL_ENDED: 'CALL_ENDED',
  RECORDING_FINISHED: 'RECORDING_FINISHED',
  ASR_SUCCEEDED: 'ASR_SUCCEEDED',
  ASR_EMPTY: 'ASR_EMPTY',
  ASR_FAILED: 'ASR_FAILED',
  LLM_FIRST_TOKEN: 'LLM_FIRST_TOKEN',
  LLM_STREAM_FINISHED: 'LLM_STREAM_FINISHED',
  TTS_QUEUED: 'TTS_QUEUED',
  TTS_FINISHED: 'TTS_FINISHED',
  TTS_FAILED: 'TTS_FAILED',
  BARGE_IN: 'BARGE_IN',
  SILENCE_TIMEOUT: 'SILENCE_TIMEOUT',
});

// ===== 副作用命令 =====
const EFFECTS = Object.freeze({
  UNLOCK_AUDIO: 'UNLOCK_AUDIO',
  DECAY_MOOD: 'DECAY_MOOD',
  FETCH_GREETING: 'FETCH_GREETING',
  START_RECORDING: 'START_RECORDING',
  STOP_RECORDING: 'STOP_RECORDING',
  SEND_ASR: 'SEND_ASR',
  SEND_CHAT: 'SEND_CHAT',
  SEND_PROACTIVE: 'SEND_PROACTIVE',
  PLAY_TTS: 'PLAY_TTS',
  STOP_TTS: 'STOP_TTS',
  KEEP_LISTENING: 'KEEP_LISTENING',
  STOP_ALL: 'STOP_ALL',
  IGNORE: 'IGNORE',
});

/**
 * 转移表：键为 `状态:事件类型`，值为 { state, effects }。
 * 不存在的键 → 保持原状态 + [IGNORE]（结构性拒绝非法转移）。
 */
const TRANSITIONS = Object.freeze({
  // --- 启动通话 ---
  [`${STATES.IDLE}:${EVENTS.CALL_STARTED}`]: {
    state: STATES.PROCESSING,
    effects: [EFFECTS.UNLOCK_AUDIO, EFFECTS.DECAY_MOOD, EFFECTS.FETCH_GREETING],
  },

  // --- 问候语 / LLM 流进入 TTS ---
  [`${STATES.PROCESSING}:${EVENTS.TTS_QUEUED}`]: {
    state: STATES.SPEAKING,
    effects: [EFFECTS.PLAY_TTS],
  },
  [`${STATES.PROCESSING}:${EVENTS.LLM_FIRST_TOKEN}`]: {
    state: STATES.SPEAKING,
    effects: [EFFECTS.PLAY_TTS],
  },

  // --- 用户说话结束，进入识别 ---
  [`${STATES.LISTENING}:${EVENTS.RECORDING_FINISHED}`]: {
    state: STATES.PROCESSING,
    effects: [EFFECTS.STOP_RECORDING, EFFECTS.SEND_ASR],
  },

  // --- ASR 结果 ---
  [`${STATES.PROCESSING}:${EVENTS.ASR_SUCCEEDED}`]: {
    state: STATES.PROCESSING,
    effects: [EFFECTS.SEND_CHAT],
  },
  [`${STATES.PROCESSING}:${EVENTS.ASR_EMPTY}`]: {
    state: STATES.LISTENING,
    effects: [EFFECTS.START_RECORDING],
  },
  [`${STATES.PROCESSING}:${EVENTS.ASR_FAILED}`]: {
    state: STATES.LISTENING,
    effects: [EFFECTS.START_RECORDING],
  },

  // --- LLM 流结束：剩余文本进 TTS ---
  [`${STATES.SPEAKING}:${EVENTS.LLM_STREAM_FINISHED}`]: {
    state: STATES.SPEAKING,
    effects: [EFFECTS.PLAY_TTS],
  },

  // --- TTS 播完：回到倾听 ---
  [`${STATES.SPEAKING}:${EVENTS.TTS_FINISHED}`]: {
    state: STATES.LISTENING,
    effects: [EFFECTS.START_RECORDING],
  },

  // --- TTS 失败：回倾听（防 SPEAKING 卡死）---
  [`${STATES.SPEAKING}:${EVENTS.TTS_FAILED}`]: {
    state: STATES.LISTENING,
    effects: [EFFECTS.START_RECORDING],
  },

  // --- 用户打断 ---
  [`${STATES.SPEAKING}:${EVENTS.BARGE_IN}`]: {
    state: STATES.LISTENING,
    effects: [EFFECTS.STOP_TTS, EFFECTS.START_RECORDING],
  },

  // --- 沉默超时主动搭话 ---
  [`${STATES.LISTENING}:${EVENTS.SILENCE_TIMEOUT}`]: {
    state: STATES.PROCESSING,
    effects: [EFFECTS.SEND_PROACTIVE],
  },

  // --- 挂断：任何活跃状态回到 IDLE ---
  [`${STATES.LISTENING}:${EVENTS.CALL_ENDED}`]: {
    state: STATES.IDLE,
    effects: [EFFECTS.STOP_ALL],
  },
  [`${STATES.PROCESSING}:${EVENTS.CALL_ENDED}`]: {
    state: STATES.IDLE,
    effects: [EFFECTS.STOP_ALL],
  },
  [`${STATES.SPEAKING}:${EVENTS.CALL_ENDED}`]: {
    state: STATES.IDLE,
    effects: [EFFECTS.STOP_ALL],
  },
});

function createMachine(initialState = STATES.IDLE) {
  if (!Object.values(STATES).includes(initialState)) {
    throw new Error(`Invalid initial state: ${initialState}`);
  }

  let current = initialState;

  return {
    /**
     * 处理事件，返回 { state, effects }。
     * 非法转移不会抛错，而是保持原状态 + [IGNORE]，避免浏览器端崩溃。
     */
    next(event) {
      if (!event || typeof event.type !== 'string') {
        return { state: current, effects: [EFFECTS.IGNORE] };
      }

      const key = `${current}:${event.type}`;
      const transition = TRANSITIONS[key];

      if (!transition) {
        return { state: current, effects: [EFFECTS.IGNORE] };
      }

      current = transition.state;
      // 返回 effects 副本，避免调用方改动共享的转移表数组
      return { state: current, effects: transition.effects.slice() };
    },

    /** 当前状态（只读） */
    get state() { return current; },

    /** 当前是否活跃通话中 */
    get inCall() { return current !== STATES.IDLE; },

    /** 重置到 IDLE（调试用） */
    reset() { current = STATES.IDLE; },
  };
}

module.exports = {
  STATES,
  EVENTS,
  EFFECTS,
  createMachine,
};
