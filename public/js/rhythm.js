/**
 * public/js/rhythm.js — 对话节奏：判断「该说 / 该听 / 该沉默」（纯逻辑，UMD-lite）
 *
 * 观澄不是计时器：沉默到点了不该机械开口，而要根据多信号判断。
 * 本模块只做「决策」，不做副作用。浏览器 <script> 加载后挂 window.GuanchengRhythm，
 * Node 单测直接 require（scripts/test-rhythm.js）。
 *
 * 方案 B：规则先筛「明显不该开口」的情况（零 token），
 * 真正拿不准（陈述句 + 沉默够久）时返回 ASK_LLM，由上层调 /api/rhythm 让 LLM 判。
 *
 * 用法：
 *   const { ACTIONS, decideRhythm } = GuanchengRhythm;   // 浏览器
 *   const { ACTIONS, decideRhythm } = require('./public/js/rhythm.js');  // Node
 *   const d = decideRhythm({ lastUserText, lastRole, silenceMs, hour, consecutiveUserCount });
 *   // d.action ∈ 'speak' | 'listen' | 'stay_silent' | 'ask_llm'
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.GuanchengRhythm = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ===== 动作 =====
  const ACTIONS = Object.freeze({
    SPEAK: 'speak',           // 该主动接话
    LISTEN: 'listen',         // 继续听，重置计时
    STAY_SILENT: 'stay_silent', // 有意沉默，不打扰
    ASK_LLM: 'ask_llm',       // 拿不准，交 LLM 判断
  });

  // ===== 语气词 / 自言自语（应保持沉默或极简回应）=====
  const EXCLAMATIONS = /^(唉|哎|哦|喔|嗯|啊|哈|哈哈|嘿嘿|呵呵|卧槽|我靠|靠|晕|烦|烦死了|妈的|草|嘁|切|好吧|行|好|是的|对|没错|嗯嗯|哦哦)\s*[。！？!?~…]*$/;

  // ===== 句末标点（判定「话说完了没」）=====
  const SENTENCE_END = /[。！？!?…~]$/;

  // ===== 连接词结尾（话明显没说完）=====
  const CONTINUATION_END = /(然后|还有|就是|而且|但是|不过|所以|因为|或者|另外|对了|话说|那个|这个|嗯|呃|然后呢|然后啊)$/;

  // ===== 疑问（期待回应 → 该接）=====
  const QUESTION_WORDS = /[？?]$|吗|呢|吧|么|怎么|什么|为什么|为啥|哪|谁|几|多少|能不能|可以吗/;

  // ===== 浓情绪关键词（人在倾泻 → 别插嘴，继续听）=====
  const INTENSE_EMOTION = /(崩溃|绝望|无助|窒息|活不下去|难过|委屈|压抑|心累|孤独|难受|焦虑|害怕|怕|痛|哭|累死了|烦死了|不开心|丧)/;

  // ===== 默认配置 =====
  const DEFAULT_CONFIG = {
    /** 沉默达到此毫秒数才考虑开口 */
    silenceThresholdMs: 15000,
    /** 深夜判定（小时范围，此时不主动搭话） */
    quietNightStart: 23,
    quietNightEnd: 7,
    /** 连续用户消息达到此数 → 情绪密度高，不插嘴 */
    intenseConsecutive: 3,
  };

  /**
   * 判定一句话是不是纯感叹/自言自语。
   */
  function isExclamation(text) {
    if (!text) return false;
    const t = String(text).trim();
    // 去标点后仍很短，且命中语气词表
    return EXCLAMATIONS.test(t);
  }

  /**
   * 判定一句话是否没说完（无句末标点 或 以连接词结尾）。
   */
  function isIncomplete(text) {
    if (!text) return false;
    const t = String(text).trim();
    if (!t) return false;
    const stripped = t.replace(/[。！？!?…~，,、；;：:\s]/g, '');
    if (stripped.length < 4) return false;        // 太短不判「没说完」（可能是"嗯"）
    if (CONTINUATION_END.test(t)) return true;    // 连接词结尾
    if (!SENTENCE_END.test(t)) return true;       // 无句末标点
    return false;
  }

  /**
   * 判定一句话是否在提问（期待回应）。
   */
  function isQuestion(text) {
    if (!text) return false;
    return QUESTION_WORDS.test(String(text).trim());
  }

  /**
   * 从文本检测「浓情绪」信号（简化版，只回答浓/不浓，供节奏判断用）。
   */
  function hasIntenseEmotion(text) {
    if (!text) return false;
    return INTENSE_EMOTION.test(String(text));
  }

  /**
   * 判断深夜（此时不主动搭话）。
   */
  function isQuietNight(hour, cfg) {
    return hour >= cfg.quietNightStart || hour < cfg.quietNightEnd;
  }

  /**
   * 核心决策：多信号 → 四态之一。
   *
   * @param {object} input
   * @param {string} input.lastUserText   最后一条用户消息（无则 ''）
   * @param {string} input.lastRole       最后一条消息的 role（'user'|'assistant'|null）
   * @param {number} input.silenceMs      已沉默毫秒数
   * @param {number} input.hour           当前小时 0-23
   * @param {number} [input.consecutiveUserCount=1] 连续用户消息数
   * @param {object} [input.config]       覆盖默认配置
   * @returns {{ action: string, reason: string }}
   */
  function decideRhythm(input = {}) {
    const cfg = { ...DEFAULT_CONFIG, ...(input.config || {}) };
    const lastUserText = String(input.lastUserText || '').trim();
    const lastRole = input.lastRole || null;
    const silenceMs = input.silenceMs ?? 0;
    const hour = input.hour ?? new Date().getHours();
    const consecutive = input.consecutiveUserCount ?? 1;

    // 0. 没有用户消息可判 → 继续听
    if (!lastUserText) {
      return { action: ACTIONS.LISTEN, reason: 'no_user_message' };
    }

    // 1. 纯感叹 / 自言自语 → 有意沉默（或极简回应，但不长篇搭话）
    if (isExclamation(lastUserText)) {
      return { action: ACTIONS.STAY_SILENT, reason: 'exclamation' };
    }

    // 2. 话没说完 → 继续听，别抢话
    if (isIncomplete(lastUserText)) {
      return { action: ACTIONS.LISTEN, reason: 'incomplete_sentence' };
    }

    // 3. 情绪浓（文本命中 / 连续多条）→ 不插嘴，让人说完
    if (hasIntenseEmotion(lastUserText) || consecutive >= cfg.intenseConsecutive) {
      return { action: ACTIONS.LISTEN, reason: 'intense_emotion' };
    }

    // 4. 在提问 → 该接（用户主动提问，任何时候都应回应，深夜也不例外）
    if (isQuestion(lastUserText)) {
      return { action: ACTIONS.SPEAK, reason: 'question_expects_reply' };
    }

    // 5. 深夜 → 有意沉默（不主动搭话，但上面已放行「回应提问」）
    if (isQuietNight(hour, cfg)) {
      return { action: ACTIONS.STAY_SILENT, reason: 'quiet_night' };
    }

    // 6. 沉默还没到阈值 → 继续听
    if (silenceMs < cfg.silenceThresholdMs) {
      return { action: ACTIONS.LISTEN, reason: 'silence_not_reached' };
    }

    // 7. 陈述句 + 沉默够久 → 模糊地带，交 LLM 判「他是在等我说，还是自己在想」
    return { action: ACTIONS.ASK_LLM, reason: 'ambiguous_statement' };
  }

  return {
    ACTIONS,
    DEFAULT_CONFIG,
    isExclamation,
    isIncomplete,
    isQuestion,
    hasIntenseEmotion,
    isQuietNight,
    decideRhythm,
  };
}));
