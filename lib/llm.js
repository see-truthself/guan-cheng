/**
 * lib/llm.js — 统一 LLM 客户端（CJS，CLI + Server 共用）
 *
 * 支持 StepFun 云端 / Ollama 本地 / OpenAI 兼容 API / 百度千帆
 * 通过 LLM_PROVIDER 环境变量切换：stepfun（默认）/ baidu / ollama
 *
 * 消除 cli/soul/llm.js 和 server.js 内联 client 的重复
 */
const path = require('path');
require('./env.js');
const OpenAI = require('openai');
const tokenMeter = require('./token-meter.js');

const BASE_URL = process.env.OPENAI_BASE_URL || 'https://api.stepfun.com/v1';
const MODEL = process.env.OPENAI_MODEL || 'step-1o-turbo-vision';

// StepFun key 判断：非 ollama 前缀的 OPENAI_API_KEY
const STEPFUN_KEY =
  process.env.OPENAI_API_KEY && !process.env.OPENAI_API_KEY.startsWith('ollama')
    ? process.env.OPENAI_API_KEY
    : null;

const client = new OpenAI({
  baseURL: BASE_URL,
  apiKey: STEPFUN_KEY || process.env.OPENAI_API_KEY || 'ollama',
  // 长驻服务到云端 API 的 keep-alive 连接会因闲置被掐断，
  // 若不下限时，下次请求会卡在 SDK 重试退避里 ~90s 才报 terminated。
  // 60s 硬超时 + 流式少重试：死连接快速失败，由上层兜底让用户重试。
  timeout: 60000,
  maxRetries: 1,
});

const DEFAULT_OPTS = { temperature: 0.8, max_tokens: 2000 };

/**
 * 流式调用 LLM，yield 文本片段
 * @param {Array} messages - OpenAI 格式消息数组
 * @param {object} [opts] - 额外参数（tools, tool_choice 等）
 * @yields {string} 文本片段
 */
async function* streamChat(messages, opts = {}) {
  try {
    if (process.env.DEBUG_LLM === '1') {
      console.error('[llm] streamChat messages:', JSON.stringify(messages, null, 2).slice(0, 4000));
    }
    tokenMeter.recordCall({ kind: 'streamChat', model: MODEL, messages, tools: Array.isArray(opts.tools) ? opts.tools.length : 0 });
    const stream = await client.chat.completions.create({
      model: MODEL,
      messages,
      stream: true,
      ...DEFAULT_OPTS,
      ...opts,
    });

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content || '';
      if (delta) yield delta;
    }
  } catch (e) {
    console.error('[llm] streamChat error:', e.constructor.name, e.message, 'status=', e.status, 'code=', e.code);
    if (e.response) {
      console.error('[llm] response status:', e.response.status);
      console.error('[llm] response data:', JSON.stringify(e.response.data).slice(0, 1000));
    }
    if (e.body) console.error('[llm] body:', JSON.stringify(e.body).slice(0, 1000));
    throw e;
  }
}

/**
 * 流式调用 LLM，yield 完整 chunk（含 tool_calls）
 * 用于需要感知 tool_calls 的 Agent 循环
 * @param {Array} messages
 * @param {object} [opts]
 * @yields {object} OpenAI stream chunk
 */
async function* streamRaw(messages, opts = {}) {
  tokenMeter.recordCall({ kind: 'streamRaw', model: MODEL, messages, tools: Array.isArray(opts.tools) ? opts.tools.length : 0 });
  const stream = await client.chat.completions.create({
    model: MODEL,
    messages,
    stream: true,
    ...DEFAULT_OPTS,
    ...opts,
  });

  for await (const chunk of stream) {
    yield chunk;
  }
}

/**
 * 非流式调用，返回完整文本
 */
async function complete(messages, opts = {}) {
  tokenMeter.recordCall({ kind: 'complete', model: MODEL, messages, tools: Array.isArray(opts.tools) ? opts.tools.length : 0 });
  const res = await client.chat.completions.create({
    model: MODEL,
    messages,
    ...DEFAULT_OPTS,
    ...opts,
  });
  return res.choices[0]?.message?.content || '';
}

/**
 * 提取 LLM 调用错误的关键信息。OpenAI SDK 的 APIError 把真正的失败原因
 * （HTTP status、响应体）藏在 e.status / e.error 上，只看 e.message
 * 经常只剩 "terminated" 之类的一句，无法定位是限流、超时还是服务端 5xx。
 */
function describeLlmError(e) {
  if (!e) return 'unknown error';
  const parts = [];
  if (e.name && e.name !== 'Error') parts.push(e.name);
  if (e.status != null) parts.push(`status=${e.status}`);
  if (e.code != null) parts.push(`code=${e.code}`);
  const body = e.error ?? e.body ?? e.response?.data;
  if (body != null) {
    const s = typeof body === 'string' ? body : JSON.stringify(body);
    if (s) parts.push(`body=${s.slice(0, 300)}`);
  }
  parts.push(e.message || String(e));
  return parts.join(' ');
}

module.exports = { client, MODEL, streamChat, streamRaw, complete, describeLlmError };

// ── 后端切换 ──
// 当 LLM_PROVIDER=baidu 时，委派到千帆模块
// 用法：LLM_PROVIDER=baidu node server.js
if (process.env.LLM_PROVIDER === 'baidu') {
  const baidu = require('./llm-baidu.js');
  module.exports = baidu;
}

// describeLlmError 是纯函数，与后端无关，任何 provider 下都保留
module.exports.describeLlmError = describeLlmError;
