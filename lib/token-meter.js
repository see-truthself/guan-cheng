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

module.exports = { estimateTokens, summarizeMessages, recordCall, readUsage, usageFile };
