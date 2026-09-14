// lib/session.js — 会话持久化（按天轮转）
// 职责：每轮对话摘要持久化 + 启动时 warm-up
//
// 文件布局：data/sessions/YYYY-MM-DD.jsonl（每行一条 {timestamp, user, assistant}）
// 历史 current.jsonl → 已由 scripts/migrate-sessions.js 迁移为 per-day 文件
//
// dataDir 可注入（与 lib/memory、lib/token-meter 一致）：
//   优先用传入的 dataDir，其次 GUANCHENG_DATA_DIR，最后默认项目根 data/。

const fs = require('fs');
const path = require('path');

const SESSIONS_DIR = 'sessions';

function resolveDataDir(dataDir) {
  return dataDir || process.env.GUANCHENG_DATA_DIR || path.join(__dirname, '..', 'data');
}

/** 'YYYY-MM-DD'（本地时区） */
function dateStr(d) {
  const dt = d instanceof Date ? d : new Date(d);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** dateStr → 当天 0 点时间戳（本地时区） */
function dayStartTs(ds) {
  const [y, m, d] = String(ds).split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

function getSessionPath(dataDir, ds) {
  return path.join(resolveDataDir(dataDir), SESSIONS_DIR, `${ds || dateStr(new Date())}.jsonl`);
}

/** 读取某天的 jsonl，返回解析后的对象数组（跳过损坏行） */
function readDayFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return [];
    const text = fs.readFileSync(filePath, 'utf-8');
    return text.trim().split('\n').filter(Boolean).map(l => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch (e) { return []; }
}

/**
 * 加载最近 N 条 warm-up 摘要。
 * 优先从当天读，不够则向前天回溯，直到凑够 limit 或没有更多文件。
 * @param {number} limit 需要的最少条数
 * @param {string} dataDir
 * @param {string} [ds] 日期 'YYYY-MM-DD'，缺省今天
 * @returns {Array<{timestamp, user, assistant}>}
 */
function loadRecentSessions(limit = 10, dataDir, ds) {
  const dir = path.join(resolveDataDir(dataDir), SESSIONS_DIR);
  const startDs = ds || dateStr(new Date());
  const results = [];

  // 最多回溯 30 天
  for (let i = 0; i < 30; i++) {
    const d = new Date(dayStartTs(startDs) - i * 86400000);
    const ds_i = dateStr(d);
    const fp = path.join(dir, `${ds_i}.jsonl`);
    const entries = readDayFile(fp);
    // 当天文件：取末尾（最新）；历史文件：也取末尾
    results.push(...entries);
    if (results.length >= limit) break;
  }

  return results.slice(-limit);
}

/**
 * 保存一轮对话摘要到当天文件。
 * @param {{user: string, assistant: string}} turn
 * @param {string} dataDir
 * @param {string} [ds] 日期 'YYYY-MM-DD'，缺省今天
 */
function saveSessionTurn(turn, dataDir, ds) {
  try {
    const ds_i = ds || dateStr(new Date());
    const fp = getSessionPath(dataDir, ds_i);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const entry = { timestamp: Date.now(), ...turn };
    fs.appendFileSync(fp, JSON.stringify(entry) + '\n', 'utf-8');
  } catch (e) {
    console.error('会话保存失败:', e.message);
  }
}

/**
 * 异步孪生（Web 主链/postRound 用，不阻塞事件循环）
 */
async function saveSessionTurnAsync(turn, dataDir, ds) {
  try {
    const ds_i = ds || dateStr(new Date());
    const fp = getSessionPath(dataDir, ds_i);
    await fs.promises.mkdir(path.dirname(fp), { recursive: true });
    const entry = { timestamp: Date.now(), ...turn };
    await fs.promises.appendFile(fp, JSON.stringify(entry) + '\n', 'utf-8');
  } catch (e) {
    console.error('会话保存失败:', e.message);
  }
}

/**
 * 获取 warm-up 上下文文本（最近 N 轮对话）。
 * 跨天文件自动补足。
 */
function getWarmUpContext(limit = 5, dataDir, ds) {
  const sessions = loadRecentSessions(limit, dataDir, ds);
  if (sessions.length === 0) return '';

  return sessions.map(s => {
    if (s.user && s.assistant) {
      return `我: ${s.user}\n观澄: ${s.assistant}`;
    }
    return '';
  }).filter(Boolean).join('\n\n');
}

module.exports = {
  dateStr,
  dayStartTs,
  getSessionPath,
  loadRecentSessions,
  saveSessionTurn,
  saveSessionTurnAsync,
  getWarmUpContext,
};
