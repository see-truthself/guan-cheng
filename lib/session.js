// lib/session.js — 会话持久化
// 职责：每轮对话摘要持久化 + 启动时 warm-up

const fs = require('fs');
const path = require('path');

const SESSIONS_DIR = 'sessions';
const SESSION_FILE = 'current.jsonl';
const SESSION_PATH = path.join(__dirname, '..', 'data', SESSIONS_DIR, SESSION_FILE);

function getSessionPath() {
  return SESSION_PATH;
}

function loadRecentSessions(limit = 10) {
  if (!fs.existsSync(SESSION_PATH)) return [];
  const lines = fs.readFileSync(SESSION_PATH, 'utf-8').trim().split('\n').filter(Boolean);
  return lines.slice(-limit).map(l => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);
}

function saveSessionTurn(turn) {
  try {
    fs.mkdirSync(path.dirname(SESSION_PATH), { recursive: true });
    const entry = {
      timestamp: Date.now(),
      ...turn,
    };
    fs.appendFileSync(SESSION_PATH, JSON.stringify(entry) + '\n', 'utf-8');
  } catch (e) {
    console.error('会话保存失败:', e.message);
  }
}

function getWarmUpContext(limit = 5) {
  const sessions = loadRecentSessions(limit);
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
