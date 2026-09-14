/**
 * public/js/voice/state-machine.js — 通话状态机核心（纯逻辑，UMD-lite）
 *
 * 参照 Ackem「编排器决定、系统执行」：只做决策，不做副作用。
 * 每个转移返回 { state, effects }，浏览器 adapter（call/*.js）把 effects 变成真实副作用。
 *
 * UMD-lite：浏览器 <script> 挂 window.GuanchengVoiceMachine，Node 单测直接 require。
 *
 * 用法：
 *   const { createMachine, STATES, EVENTS, EFFECTS } = GuanchengVoiceMachine;   // 浏览器
 *   const { createMachine } = require('./public/js/voice/state-machine.js');     // Node
 *   const m = createMachine();
 *   const { state, effects } = m.next({ type: 'CALL_STARTED' });
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.GuanchengVoiceMachine = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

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
    CALL_RESUME: 'CALL_RESUME',       // 冷却期快速重进（跳过问候直接听）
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

    // --- 冷却期快速重进：跳过问候，直接听 ---
    [`${STATES.IDLE}:${EVENTS.CALL_RESUME}`]: {
      state: STATES.LISTENING,
      effects: [EFFECTS.UNLOCK_AUDIO, EFFECTS.DECAY_MOOD, EFFECTS.START_RECORDING],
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
    // 防御：已在 PROCESSING 时再次收到 RECORDING_FINISHED（mediaRecorder.onstop 双重触发），忽略
    [`${STATES.PROCESSING}:${EVENTS.RECORDING_FINISHED}`]: {
      state: STATES.PROCESSING,
      effects: [EFFECTS.IGNORE],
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
    [`${STATES.PROCESSING}:${EVENTS.BARGE_IN}`]: {
      state: STATES.LISTENING,
      effects: [EFFECTS.STOP_TTS, EFFECTS.START_RECORDING],
    },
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
        return { state: current, effects: transition.effects.slice() };
      },

      get state() { return current; },
      get inCall() { return current !== STATES.IDLE; },
      reset() { current = STATES.IDLE; },
    };
  }

  return { STATES, EVENTS, EFFECTS, createMachine };
}));
