/**
 * lib/postLlmCheck.js — Post-LLM 输出质量检查
 *
 * 职责：检测模型回复中的明显问题（不是硬过滤，是提醒和软修正）。
 * 真正的人格来自 few-shot 示例 + 心/时间感注入，不靠封嘴。
 *
 * 纯逻辑，零副作用，可单测。
 *
 * 用法：
 *   const { postLlmCheck } = require('./lib/postLlmCheck.js');
 *   const result = postLlmCheck(aiReply, { intent: 'create' });
 *   if (result.warning) → 可以打个日志，或者让模型再想一次
 */

/**
 * verbose 阈值按意图/模式走：创作/分析/口语陪练天然需要长回复，放行；
 * 闲聊/情感陪伴/语音要保持克制，阈值收紧。
 */
const VERBOSE_LIMITS = {
  // 需要长回复的意图：写作反馈、对比分析、翻译润色
  create: 1500,    // 创作
  analyze: 1500,   // 分析
  // 默认（chat / comfort / query / review / execute）：陪伴要克制
  default: 400,
};

/**
 * 模式档位（优先于 intent 查表）。
 * oral = 英语口语陪练：需要展开讲解、举例，放宽到与创作同级。
 */
const MODE_LIMITS = {
  call: 200,      // 语音通话：口语短句，最严
  oral: 1500,     // 英语口语陪练：需要展开讲解
};

/**
 * 检查模型回复质量。
 * @param {string} text 模型回复文本
 * @param {object} [opts]
 * @param {string} [opts.intent] 意图（router.classify 的结果），决定 verbose 阈值
 * @param {string} [opts.mode] 模式（chat/call/oral）；call 最严，oral 放宽
 * @returns {{ warning: boolean, label: string|null, hint: string }}
 *   - warning: 是否有需要关注的问题
 *   - label: 问题类型
 *   - hint: 给模型的温和提示（不是命令，可以忽略）
 */
function postLlmCheck(text, opts = {}) {
  if (!text || typeof text !== 'string') {
    return { warning: false, label: null, hint: '' };
  }

  // 检测"作为AI"——这是唯一硬性问题，因为 confidant l6_boundary 明确禁止
  if (/作为AI|我是AI|我只是AI/.test(text)) {
    return {
      warning: true,
      label: 'self-dehumanize',
      hint: '你说了"作为AI"。你是观澄，不说这种话。',
    };
  }

  // 检测超长回复——阈值按意图/模式放行，提醒但不强制
  const limit = verboseLimit(opts);
  if (text.length > limit) {
    return {
      warning: true,
      label: 'verbose',
      hint: '说得有点多。观澄通常话不多。',
    };
  }

  // 检测"好问题"开头——温和提醒
  if (/^(好问题|你说得对|这个想法不错|我理解你的感受)[，。！？]/.test(text)) {
    return {
      warning: true,
      label: 'canned-opener',
      hint: '开头有点客服腔。直接回应内容。',
    };
  }

  return { warning: false, label: null, hint: '' };
}

/**
 * 计算 verbose 阈值。
 * 模式优先：call 语音收紧 200，oral 口语陪练放宽 1500；
 * 其余按意图查表，缺省 400。
 */
function verboseLimit(opts = {}) {
  if (opts.mode && Object.prototype.hasOwnProperty.call(MODE_LIMITS, opts.mode)) {
    return MODE_LIMITS[opts.mode];
  }
  if (opts.intent && Object.prototype.hasOwnProperty.call(VERBOSE_LIMITS, opts.intent)) {
    return VERBOSE_LIMITS[opts.intent];
  }
  return VERBOSE_LIMITS.default;
}

module.exports = { postLlmCheck, verboseLimit, VERBOSE_LIMITS, MODE_LIMITS };
