/**
 * call/sessions.js — 多会话管理
 *
 * 觀澄不再只有一个 messages[]，而是按 session 隔离。
 * 每个会话有 id、title（首条用户消息）、createdAt。
 * localStorage 结构：
 *   guancheng-sessions  → [{id, title, createdAt, messageCount}, ...]
 *   guancheng-session-{id} → [messages...]
 *   guancheng-current-session → id
 */

const SESSIONS_KEY = 'guancheng-sessions';
const SESSION_PREFIX = 'guancheng-session-';
const CURRENT_SESSION_KEY = 'guancheng-current-session';

// ===== 会话 CRUD =====

function listSessions() {
  try {
    return JSON.parse(localStorage.getItem(SESSIONS_KEY) || '[]');
  } catch (e) { return []; }
}

function saveSessionsList(list) {
  try { localStorage.setItem(SESSIONS_KEY, JSON.stringify(list)); } catch (e) {}
}

function getSessionMessages(id) {
  try {
    return JSON.parse(localStorage.getItem(SESSION_PREFIX + id) || '[]');
  } catch (e) { return []; }
}

function saveSessionMessages(id, msgs) {
  try { localStorage.setItem(SESSION_PREFIX + id, JSON.stringify(msgs)); } catch (e) {}
}

function getCurrentSessionId() {
  return localStorage.getItem(CURRENT_SESSION_KEY) || null;
}

function setCurrentSessionId(id) {
  localStorage.setItem(CURRENT_SESSION_KEY, id);
}

/** 创建新会话，返回 id */
function createSession() {
  const id = 's-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const session = { id, title: '新对话', createdAt: Date.now(), messageCount: 0 };
  const list = listSessions();
  list.unshift(session);
  saveSessionsList(list);
  saveSessionMessages(id, []);
  setCurrentSessionId(id);
  return id;
}

/** 更新会话元信息（标题、消息数） */
function updateSessionMeta(id, msgs) {
  const list = listSessions();
  const s = list.find(x => x.id === id);
  if (!s) return;
  // 标题取第一条用户消息的前 20 字
  const firstUser = msgs.find(m => m.role === 'user');
  if (firstUser) {
    s.title = firstUser.content.slice(0, 20).replace(/\n/g, ' ');
    if (firstUser.content.length > 20) s.title += '…';
  }
  s.messageCount = msgs.length;
  saveSessionsList(list);
}

/** 切换到指定会话，返回该会话的消息 */
function switchSession(id) {
  setCurrentSessionId(id);
  return getSessionMessages(id);
}

/** 删除会话 */
function deleteSession(id) {
  let list = listSessions();
  list = list.filter(x => x.id !== id);
  saveSessionsList(list);
  try { localStorage.removeItem(SESSION_PREFIX + id); } catch (e) {}
  // 如果删的是当前会话，切到第一个或新建
  if (getCurrentSessionId() === id) {
    if (list.length > 0) {
      return switchSession(list[0].id);
    } else {
      createSession();
      return [];
    }
  }
  return null;
}

/** 初始化：确保至少有一个会话，且是今天的 */
function ensureSession() {
  const currentId = getCurrentSessionId();
  const list = listSessions();

  // 如果当前会话存在且是今天创建的 → 复用
  if (currentId) {
    const s = list.find(x => x.id === currentId);
    if (s && isToday(s.createdAt)) return currentId;
  }

  // 如果最近的会话是今天的 → 切过去
  if (list.length > 0 && isToday(list[0].createdAt)) {
    setCurrentSessionId(list[0].id);
    return list[0].id;
  }

  // 今天的会话不存在 → 创建新的（昨天的自动留在历史里）
  return createSession();
}

/** 判断时间戳是否是今天 */
function isToday(ts) {
  const d = new Date(ts);
  const now = new Date();
  return d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate();
}

/** 保存当前会话的消息 */
function saveCurrentMessages(msgs) {
  const id = getCurrentSessionId();
  if (!id) return;
  saveSessionMessages(id, msgs);
  updateSessionMeta(id, msgs);
}

/**
 * 跨午夜自动归档：每分钟检查一次日期是否变更。
 * 如果跨天了，把当前会话保留在历史，自动创建新会话。
 * 不会打断正在进行的对话——只是下次保存时写入新 session。
 */
let _lastDay = new Date().toDateString();
setInterval(() => {
  const today = new Date().toDateString();
  if (today !== _lastDay) {
    _lastDay = today;
    // 正在生成时不打断，等下一轮空闲再归档
    if (typeof isGenerating !== 'undefined' && isGenerating) return;
    console.log('📅 跨午夜，自动创建新会话');
    createSession();
    if (typeof messages !== 'undefined') messages.length = 0;
    if (typeof renderPersistedMessages === 'function') renderPersistedMessages();
  }
}, 60000);

/** 按天分组：{ label, sessions[] } */
function groupSessionsByDay() {
  const list = listSessions();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterday = today - 86400000;
  const weekAgo = today - 7 * 86400000;
  const monthAgo = today - 30 * 86400000;

  const groups = [
    { label: '今天', cutoff: today, sessions: [] },
    { label: '昨天', cutoff: yesterday, sessions: [] },
    { label: '近 7 天', cutoff: weekAgo, sessions: [] },
    { label: '近 30 天', cutoff: monthAgo, sessions: [] },
    { label: '更早', cutoff: 0, sessions: [] },
  ];

  for (const s of list) {
    const t = s.createdAt;
    if (t >= today) groups[0].sessions.push(s);
    else if (t >= yesterday) groups[1].sessions.push(s);
    else if (t >= weekAgo) groups[2].sessions.push(s);
    else if (t >= monthAgo) groups[3].sessions.push(s);
    else groups[4].sessions.push(s);
  }

  return groups.filter(g => g.sessions.length > 0);
}

// ===== 面对面（通话模式）独立存储 =====
// 与文字模式隔离，有自己的按日记忆
// localStorage:
//   guancheng-call-history → [{ date, messages[] }, ...]  按日期分组
//   guancheng-call-today   → [messages...]  当日通话消息（实时写入）

const CALL_HISTORY_KEY = 'guancheng-call-history';
const CALL_TODAY_KEY = 'guancheng-call-today';

/** 获取当日通话消息 */
function getCallTodayMessages() {
  try {
    return JSON.parse(localStorage.getItem(CALL_TODAY_KEY) || '[]');
  } catch (e) { return []; }
}

/** 保存当日通话消息 */
function saveCallTodayMessages(msgs) {
  try { localStorage.setItem(CALL_TODAY_KEY, JSON.stringify(msgs)); } catch (e) {}
}

/** 获取历史通话记录（按日期分组） */
function getCallHistory() {
  try {
    return JSON.parse(localStorage.getItem(CALL_HISTORY_KEY) || '[]');
  } catch (e) { return []; }
}

/** 归档当日通话到历史（通话结束或日期变更时调用） */
function archiveCallToday() {
  const todayMsgs = getCallTodayMessages();
  if (todayMsgs.length === 0) return;

  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const history = getCallHistory();

  // 合并到同日记录
  const existing = history.find(h => h.date === today);
  if (existing) {
    existing.messages.push(...todayMsgs);
  } else {
    history.unshift({ date: today, messages: todayMsgs });
  }

  try { localStorage.setItem(CALL_HISTORY_KEY, JSON.stringify(history)); } catch (e) {}
  // 清空当日暂存
  try { localStorage.removeItem(CALL_TODAY_KEY); } catch (e) {}
}

// ===== 面对面历史：分组 / 回放 / 删除（记录面板「面对面」Tab 用）=====

/** 'YYYY-MM-DD' → 当天本地 0 点时间戳 */
function dayStartTs(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** 今天的历史记录键（与 archiveCallToday 同一算法：UTC ISO 日期） */
function callDayKeyNow() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * 面对面历史按天分组（今天/昨天/近7天/近30天/更早）。
 * 当日条目 = call-history 今日记录 + call-today 未归档实时消息合并。
 * 纯逻辑，可单测。
 * @returns {Array<{label: string, items: Array<{date: string, count: number}>}>}
 */
function groupCallHistoryByDay() {
  const now = new Date();
  const todayTs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const cutoffs = [
    { label: '今天', min: todayTs, items: [] },
    { label: '昨天', min: todayTs - 86400000, items: [] },
    { label: '近 7 天', min: todayTs - 7 * 86400000, items: [] },
    { label: '近 30 天', min: todayTs - 30 * 86400000, items: [] },
    { label: '更早', min: 0, items: [] },
  ];

  const byDate = new Map();
  for (const h of getCallHistory()) {
    if (h && h.date && Array.isArray(h.messages)) {
      byDate.set(h.date, (byDate.get(h.date) || 0) + h.messages.length);
    }
  }
  const todayLive = getCallTodayMessages();
  if (todayLive.length > 0) {
    const key = callDayKeyNow();
    byDate.set(key, (byDate.get(key) || 0) + todayLive.length);
  }

  for (const [date, count] of byDate) {
    const ts = dayStartTs(date);
    const g = cutoffs.find(c => ts >= c.min) || cutoffs[cutoffs.length - 1];
    g.items.push({ date, count });
  }
  for (const g of cutoffs) g.items.sort((a, b) => b.date.localeCompare(a.date));
  return cutoffs.filter(c => c.items.length > 0);
}

/** 取某日（YYYY-MM-DD）完整面对面对话；当日 = 归档记录 + 未归档实时消息 */
function getCallDayMessages(date) {
  const msgs = [];
  const h = getCallHistory().find(x => x.date === date);
  if (h && Array.isArray(h.messages)) msgs.push(...h.messages);
  if (date === callDayKeyNow()) msgs.push(...getCallTodayMessages());
  return msgs;
}

/** 删除某日面对面记录（当日同时清掉未归档实时消息） */
function deleteCallDay(date) {
  if (date === callDayKeyNow()) {
    try { localStorage.removeItem(CALL_TODAY_KEY); } catch (e) {}
  }
  const history = getCallHistory().filter(h => h.date !== date);
  try { localStorage.setItem(CALL_HISTORY_KEY, JSON.stringify(history)); } catch (e) {}
}

/** 面对面检索文字对话（只读，不写入） */
function searchChatMessages(keyword) {
  const results = [];
  const sessions = listSessions();
  for (const s of sessions) {
    const msgs = getSessionMessages(s.id);
    for (const m of msgs) {
      if (m.content && m.content.includes(keyword)) {
        results.push({ sessionId: s.id, role: m.role, content: m.content.slice(0, 100), date: s.createdAt });
      }
    }
  }
  return results;
}

/** 获取最近 N 条文字对话（只读，供面对面参考上下文） */
function getRecentChatMessages(n = 20) {
  const all = [];
  const sessions = listSessions();
  for (const s of sessions) {
    const msgs = getSessionMessages(s.id);
    all.push(...msgs.map(m => ({ ...m, sessionId: s.id })));
  }
  return all.slice(-n);
}

console.log('📂 call/sessions.js 已加载');
