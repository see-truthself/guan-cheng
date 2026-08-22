// lib/session.js — 会话持久化
// 职责：每轮对话摘要持久化 + 启动时 warm-up
//
// dataDir 可注入（与 lib/memory、lib/token-meter 一致）：
//   优先用传入的 dataDir，其次 GUANCHENG_DATA_DIR，最后默认项目根 data/。

const fs = require('fs');
const path = require('path');

const SESSIONS_DIR = 'sessions';
const SESSION_FILE = 'current.jsonl';

function resolveDataDir(dataDir) {
  return dataDir || process.env.GUANCHENG_DATA_DIR || path.join(__dirname, '..', 'data');
}

function getSessionPath(dataDir) {
  return path.join(resolveDataDir(dataDir), SESSIONS_DIR, SESSION_FILE);
}

function loadRecentSessions(limit = 10, dataDir) {
  const fp = getSessionPath(dataDir);
  if (!fs.existsSync(fp)) return [];
  const lines = fs.readFileSync(fp, 'utf-8').trim().split('\n').filter(Boolean);
  return lines.slice(-limit).map(l => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);
}

function saveSessionTurn(turn, dataDir) {
  try {
    const fp = getSessionPath(dataDir);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const entry = {
      timestamp: Date.now(),
      ...turn,
    };
    fs.appendFileSync(fp, JSON.stringify(entry) + '\n', 'utf-8');
  } catch (e) {
    console.error('会话保存失败:', e.message);
  }
}

function getWarmUpContext(limit = 5, dataDir) {
  const sessions = loadRecentSessions(limit, dataDir);
  if (sessions.length === 0) return '';

  const lines = sessions.map(s => {
    if (s.user && s.assistant) {
      return `我: ${s.user}\n观澄: ${s.assistant}`;
    }
    return '';
  }).filter(Boolean);

  return lines.join('\n\n');
}

module.exports = {
  getSessionPath,
  loadRecentSessions,
  saveSessionTurn,
  getWarmUpContext,
};
