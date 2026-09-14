/**
 * lib/token-meter.js — token 用量估算与记录
 *
 * 估算规则（无 tokenizer 依赖的近似）：
 *   中文/全角 ~0.8 token/字，其余 ~1 token/4 字符。
 * 记录到 data/token-usage.jsonl（已 gitignore），供 maintain 脚本出周报。
 * TOKEN_LOG=0 可关闭；观测失败不影响主链路。
 */

const fs = require('fs');
const path = require('path');

const CJK_RE = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g;

function estimateTokens(text) {
  if (!text) return 0;
  const s = String(text);
  const cjk = (s.match(CJK_RE) || []).length;
  const other = s.length - cjk;
  return Math.ceil(cjk * 0.8 + other / 4);
}

function summarizeMessages(messages) {
  const summary = { system: 0, user: 0, assistant: 0, tool: 0, totalChars: 0, estTokens: 0 };
  if (!Array.isArray(messages)) return summary;
  for (const m of messages) {
    const chars = m?.content?.length || 0;
    summary.totalChars += chars;
    const role = m?.role || 'unknown';
    if (role in summary) summary[role] += chars;
  }
  summary.estTokens = estimateTokens(messages.map(m => m?.content || '').join('\n'));
  return summary;
}

function usageFile() {
  const root = process.env.GUANCHENG_DATA_DIR || path.resolve(__dirname, '..', 'data');
  return path.join(root, 'token-usage.jsonl');
}

/** @param {string} [dataDir] - 显式数据目录（优先于 env 与默认值，读侧专用） */
function breakdownFile(dataDir) {
  const root = dataDir || process.env.GUANCHENG_DATA_DIR || path.resolve(__dirname, '..', 'data');
  return path.join(root, 'prompt-breakdown.jsonl');
}

/** @param {string} [dataDir] - 显式数据目录（优先于 env 与默认值，读侧专用） */
function turnMetricsFile(dataDir) {
  const root = dataDir || process.env.GUANCHENG_DATA_DIR || path.resolve(__dirname, '..', 'data');
  return path.join(root, 'turn-metrics.jsonl');
}

/**
 * 记录一次 LLM 调用。
 * @param {object} opts
 * @param {string} opts.kind - streamChat / streamRaw / complete
 * @param {string} opts.model
 * @param {Array} opts.messages
 * @param {number} [opts.tools] - 注入的工具数量
 */
function recordCall({ kind, model, messages, tools = 0 }) {
  if (process.env.TOKEN_LOG === '0') return null;
  const summary = summarizeMessages(messages);
  const entry = {
    timestamp: Date.now(),
    kind,
    model,
    tools,
    ...summary,
  };
  try {
    fs.appendFileSync(usageFile(), JSON.stringify(entry) + '\n', 'utf-8');
  } catch (e) {
    console.error('[token-meter] 记录失败:', e.message);
  }
  return entry;
}

function readUsage(limit = 1000) {
  const fp = usageFile();
  if (!fs.existsSync(fp)) return [];
  return fs.readFileSync(fp, 'utf-8')
    .trim().split('\n').filter(Boolean).slice(-limit)
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
}

// ===== system prompt 分块明细 =====
// 只记总数的话，"这轮为什么贵"永远只能靠猜。分块落盘后，瘦身才有依据。

// 串行队列：并发的请求不会交错写坏行（热路径异步，不阻塞 SSE 首字）
let breakdownQueue = Promise.resolve();

/**
 * 记录一轮 system prompt 的分块构成。
 * 观测失败不影响主链路——吞掉异常，只打日志。
 * @param {object} opts
 * @param {string} [opts.mode] - 模式名
 * @param {string} [opts.source] - 入口标识（web / cli / audit）
 * @param {Array<{key:string,chars:number,estTokens:number}>} opts.blocks
 * @param {number} [opts.totalChars]
 * @param {number} [opts.estTokens]
 */
function recordPromptBreakdown({ mode = 'default', source = 'web', blocks = [], totalChars, estTokens }) {
  if (process.env.TOKEN_LOG === '0') return null;
  const entry = {
    timestamp: Date.now(),
    mode,
    source,
    totalChars: totalChars ?? blocks.reduce((s, b) => s + (b.chars || 0), 0),
    estTokens: estTokens ?? blocks.reduce((s, b) => s + (b.estTokens || 0), 0),
    blocks: blocks.map(b => ({ key: b.key, chars: b.chars || 0, estTokens: b.estTokens || 0 })),
  };
  breakdownQueue = breakdownQueue
    .then(() => fs.promises.appendFile(breakdownFile(), JSON.stringify(entry) + '\n', 'utf-8'))
    .catch(e => { console.error('[token-meter] prompt 分块记录失败:', e.message); });
  return entry;
}

/** 等待队列里的分块写入落盘（测试与优雅退出用）。 */
function flushPromptBreakdown() {
  return breakdownQueue;
}

// ===== 每轮交互指标（V7.1.5 Phase 1：先上尺子）=====
// 只记 prompt 构成的话，"这轮为什么慢"永远只能靠猜。
// 首字耗时 / 工具逐次耗时 / 失败与重试落盘后，优化才有对照组。

// 串行队列：与分块队列同款，并发请求不交错写坏行（热路径异步，不阻塞 SSE 首字）
let turnMetricsQueue = Promise.resolve();

/**
 * 记录一轮交互的运行指标。
 * 观测失败不影响主链路——吞掉异常，只打日志。
 * @param {object} entry
 * @param {string} [entry.mode] - chat / call
 * @param {string|null} [entry.intent] - 路由意图（早退轮为 null）
 * @param {string|null} [entry.focus] - 神聚焦点
 * @param {string} [entry.path] - agent / direct / silence / prellm / garbled / error
 * @param {number|null} [entry.ttftMs] - 首字耗时（请求到首个 SSE 字节）
 * @param {number} [entry.totalMs] - 整轮耗时
 * @param {Array<{name:string,ms:number,blocked?:boolean}>} [entry.tools] - 工具逐次耗时
 * @param {boolean} [entry.llmFailed]
 * @param {number} [entry.retries]
 */
function recordTurnMetrics(entry = {}) {
  if (process.env.TOKEN_LOG === '0') return null;
  const e = {
    timestamp: Date.now(),
    mode: entry.mode || 'chat',
    intent: entry.intent ?? null,
    focus: entry.focus ?? null,
    path: entry.path || 'unknown',
    ttftMs: entry.ttftMs ?? null,
    totalMs: entry.totalMs ?? null,
    toolCount: Array.isArray(entry.tools) ? entry.tools.length : 0,
    tools: Array.isArray(entry.tools) ? entry.tools : [],
    llmFailed: !!entry.llmFailed,
    retries: entry.retries || 0,
  };
  turnMetricsQueue = turnMetricsQueue
    .then(() => fs.promises.appendFile(turnMetricsFile(), JSON.stringify(e) + '\n', 'utf-8'))
    .catch(err => { console.error('[token-meter] turn 指标记录失败:', err.message); });
  return e;
}

/** 等待队列里的指标写入落盘（测试与优雅退出用）。 */
function flushTurnMetrics() {
  return turnMetricsQueue;
}

function readTurnMetrics(limit = 500, dataDir) {
  const fp = turnMetricsFile(dataDir);
  if (!fs.existsSync(fp)) return [];
  return fs.readFileSync(fp, 'utf-8')
    .trim().split('\n').filter(Boolean).slice(-limit)
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
}

function readPromptBreakdown(limit = 500, dataDir) {
  const fp = breakdownFile(dataDir);
  if (!fs.existsSync(fp)) return [];
  return fs.readFileSync(fp, 'utf-8')
    .trim().split('\n').filter(Boolean).slice(-limit)
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
}

/**
 * 聚合分块记录 → 每块的平均字符数/token、命中轮次、占比。
 * @param {Array} records - readPromptBreakdown 的结果
 * @returns {{samples:number, avgTotalChars:number, avgEstTokens:number, rows:Array}}
 */
function aggregateBreakdown(records = []) {
  const acc = new Map();
  let samples = 0;
  let totalChars = 0;
  let totalTokens = 0;

  for (const r of records) {
    if (!r || !Array.isArray(r.blocks)) continue;
    samples++;
    totalChars += r.totalChars || 0;
    totalTokens += r.estTokens || 0;
    // 同 key 可能在一份 prompt 里出现多块（如模式经验层）：字符要块块累加，
    // 但出现率按"轮"算——不然 hits 超过 samples，报表会出现 117% 这种鬼数
    const seen = new Set();
    for (const b of r.blocks) {
      const cur = acc.get(b.key) || { key: b.key, chars: 0, estTokens: 0, hits: 0 };
      cur.chars += b.chars || 0;
      cur.estTokens += b.estTokens || 0;
      if (!seen.has(b.key)) { cur.hits += 1; seen.add(b.key); }
      acc.set(b.key, cur);
    }
  }

  const rows = [...acc.values()]
    // 按"每轮平均字符"排，而不是累计——只在少数轮次出现的大块不该冒充头号成本
    .sort((a, b) => (b.chars - a.chars) || (b.hits - a.hits) || a.key.localeCompare(b.key))
    .map(r => ({
      key: r.key,
      chars: samples ? Math.round(r.chars / samples) : 0,
      estTokens: samples ? Math.round(r.estTokens / samples) : 0,
      hits: r.hits,
      presence: samples ? r.hits / samples : 0,
      pct: totalChars ? (r.chars / totalChars) * 100 : 0,
    }));

  return {
    samples,
    avgTotalChars: samples ? Math.round(totalChars / samples) : 0,
    avgEstTokens: samples ? Math.round(totalTokens / samples) : 0,
    rows,
  };
}

module.exports = {
  estimateTokens,
  summarizeMessages,
  recordCall,
  readUsage,
  usageFile,
  recordPromptBreakdown,
  flushPromptBreakdown,
  readPromptBreakdown,
  aggregateBreakdown,
  breakdownFile,
  recordTurnMetrics,
  flushTurnMetrics,
  readTurnMetrics,
  turnMetricsFile,
};
