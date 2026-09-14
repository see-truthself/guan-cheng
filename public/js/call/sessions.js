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

function listSessions(mode) {
  try {
    const list = JSON.parse(localStorage.getItem(SESSIONS_KEY) || '[]');
    if (mode) return list.filter(s => s.mode === mode);
    return list;
  } catch (e) { return []; }
}

function saveSessionsList(list) {
  try { localStorage.setItem(SESSIONS_KEY, JSON.stringify(list)); } catch (e) {}
  try { syncPut('sessions-list', list); } catch (e) { console.warn('[sessions] 服务端同步失败（已脱网降级）:', e.message); }
}

function getSessionMessages(id) {
  try {
    return JSON.parse(localStorage.getItem(SESSION_PREFIX + id) || '[]');
  } catch (e) { return []; }
}

function saveSessionMessages(id, msgs) {
  try { localStorage.setItem(SESSION_PREFIX + id, JSON.stringify(msgs)); } catch (e) {}
  if (SAFE_ID_RE.test(id)) syncPut('session/' + id, msgs);
}

function getCurrentSessionId() {
  return localStorage.getItem(CURRENT_SESSION_KEY) || null;
}

function setCurrentSessionId(id) {
  localStorage.setItem(CURRENT_SESSION_KEY, id);
  // 同步到服务端，确保 reload 时 adoptSnapshot 拿到的是今天的会话
  try { syncPut('current-session', id); } catch (e) { /* 静默降级 */ }
}

/** 创建新会话，返回 id */
function createSession(mode = 'chat') {
  const id = 's-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const session = { id, title: '新对话', createdAt: Date.now(), messageCount: 0, mode };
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

/** 删除会话（异步，等后端确认后再更新前端） */
async function deleteSession(id) {
  let list = listSessions();
  list = list.filter(x => x.id !== id);
  saveSessionsList(list);
  try { localStorage.removeItem(SESSION_PREFIX + id); } catch (e) {}

  // 等后端确认删除成功，失败则回滚前端状态
  if (SAFE_ID_RE.test(id)) {
    try {
      await syncDelete('session/' + id);
    } catch (e) {
      // 后端删除失败，回滚
      list = listSessions();
      list.unshift({ id, title: '新对话', createdAt: Date.now(), messageCount: 0 });
      saveSessionsList(list);
      saveSessionMessages(id, []);
      alert('删除失败，请检查网络后重试');
      return null;
    }
  }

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
function ensureSession(mode = 'chat') {
  const currentId = getCurrentSessionId();
  const list = listSessions(mode);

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
  return createSession(mode);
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
    // 正在生成时不打断，等下一轮空闲再归档
    if (typeof isGenerating !== 'undefined' && isGenerating) return;
    _lastDay = today;
    console.log('📅 跨午夜，自动创建新会话');
    createSession();
    if (typeof messages !== 'undefined') messages.length = 0;
    if (typeof renderPersistedMessages === 'function') renderPersistedMessages();
  }
}, 60000);

/** 按天分组：{ label, sessions[] } */
function groupSessionsByDay(mode) {
  const list = listSessions(mode);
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
  syncPut('call-today', msgs);
}

/** 获取历史通话记录（按日期分组） */
function getCallHistory() {
  try {
    return JSON.parse(localStorage.getItem(CALL_HISTORY_KEY) || '[]');
  } catch (e) { return []; }
}

/** 归档通话到历史（用实际消息日期，跨天不会续到错误日期） */
function archiveCallToday() {
  const todayMsgs = getCallTodayMessages();
  if (todayMsgs.length === 0) return;

  // 用最后一条消息的时间戳决定归档日期（跨天通话归档到实际日期）
  const lastTs = todayMsgs[todayMsgs.length - 1]?.timestamp
    || todayMsgs[todayMsgs.length - 1]?._ts
    || Date.now();
  const callDate = new Date(lastTs);
  const archiveDate = `${callDate.getFullYear()}-${String(callDate.getMonth()+1).padStart(2,'0')}-${String(callDate.getDate()).padStart(2,'0')}`;

  const history = getCallHistory();
  const existing = history.find(h => h.date === archiveDate);
  if (existing) {
    existing.messages.push(...todayMsgs);
  } else {
    history.unshift({ date: archiveDate, messages: todayMsgs });
  }

  try { localStorage.setItem(CALL_HISTORY_KEY, JSON.stringify(history)); } catch (e) {}
  try { localStorage.removeItem(CALL_TODAY_KEY); } catch (e) {}
  syncPut('call-history', history);
  syncDelete('call-today');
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

/** 删除某日面对面记录（当日同时清掉未归档实时消息）。
 *  必须同步服务端真相源——否则下次刷新 adoptSnapshot 会把删掉的日期原样搬回来（复活） */
function deleteCallDay(date) {
  if (date === callDayKeyNow()) {
    try { localStorage.removeItem(CALL_TODAY_KEY); } catch (e) {}
    syncDelete('call-today');
  }
  const history = getCallHistory().filter(h => h.date !== date);
  try { localStorage.setItem(CALL_HISTORY_KEY, JSON.stringify(history)); } catch (e) {}
  syncPut('call-history', history);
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

// ===== 服务端持久化：写穿透 + 启动 adopt-or-migrate =====
// 真相源边界：data/ui-store/ = 会话 UI 结构（列表/消息/面对面记录）；
// events.jsonl = 对话记忆（后端 memory 层），两者互不读写。
// localStorage 从"唯一存储"降级为缓存：每次写入即穿透到服务端；
// 启动时以服务端快照为准（adopt），服务端为空且本地有数据时由前端发起一次性迁移。

const UI_API = '/api/ui';
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

// adopt/migrate 完成前禁止写穿透——防止页面加载时 ensureSession 新建的空会话
// 把服务端的好数据覆盖掉（时序竞态）
let uiStoreReady = false;

function syncPut(path, data) {
  if (!uiStoreReady) return;
  fetch(`${UI_API}/${path}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  }).catch(e => console.error('[ui-store] 写入失败:', path, e.message));
}

function syncDelete(path) {
  if (!uiStoreReady) return Promise.resolve();
  return fetch(`${UI_API}/${path}`, { method: 'DELETE' })
    .then(res => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    })
    .catch(e => console.error('[ui-store] 删除失败:', path, e.message));
}

/** 把服务端快照写进 localStorage 缓存 */
function adoptSnapshot(snap) {
  try {
    if (Array.isArray(snap.sessionsList)) {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(snap.sessionsList));
      // 缓存对齐真相源：列表外的孤儿会话键清掉，防本地脏数据活过 adopt
      // （如服务端已删除的污染会话，本地消息缓存不清会继续被渲染）
      const alive = new Set(snap.sessionsList.map(x => x.id));
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith(SESSION_PREFIX) && !alive.has(k.slice(SESSION_PREFIX.length))) {
          localStorage.removeItem(k);
        }
      }
    }
    // 服务端 currentSessionId 只在会话仍然存在且是今天的才覆盖本地
    // （防止昨天创建的 ID 在跨天后把今天的新会话覆盖回去）
    if (snap.currentSessionId && SAFE_ID_RE.test(snap.currentSessionId)) {
      const serverCurrent = (snap.sessionsList || []).find(x => x.id === snap.currentSessionId);
      if (serverCurrent && isToday(serverCurrent.createdAt)) {
        localStorage.setItem(CURRENT_SESSION_KEY, snap.currentSessionId);
      }
      // 否则：保留本地 currentSessionId（今天是新会话）
    }
    for (const [id, msgs] of Object.entries(snap.sessions || {})) {
      if (SAFE_ID_RE.test(id) && Array.isArray(msgs)) {
        localStorage.setItem(SESSION_PREFIX + id, JSON.stringify(msgs));
      }
    }
    if (Array.isArray(snap.callHistory)) {
      localStorage.setItem(CALL_HISTORY_KEY, JSON.stringify(snap.callHistory));
    }
    if (Array.isArray(snap.callToday)) {
      localStorage.setItem(CALL_TODAY_KEY, JSON.stringify(snap.callToday));
    }
  } catch (e) { console.warn('[ui-store] 快照写入缓存失败:', e.message); }
}

/** adopt 后刷新内存态：当前会话消息若与服务端不一致则覆盖重渲染 */
function refreshFromStore() {
  try {
    const id = getCurrentSessionId();
    if (id && typeof messages !== 'undefined') {
      // 按流过滤后再比对/回灌——否则旧脏数据会让刷新把工作台「回滚」成污染快照
      const fresh = getSessionMessages(id).filter(m => !m._callMode);
      const same = fresh.length === messages.length
        && fresh.every((m, i) => m && messages[i] && m.content === messages[i].content);
      if (!same) {
        messages.length = 0;
        messages.push(...fresh);
        if (typeof rerenderChatArea === 'function') rerenderChatArea();
        else if (typeof renderPersistedMessages === 'function') renderPersistedMessages();
      }
    }
    if (typeof renderHistoryPanel === 'function') renderHistoryPanel();
  } catch (e) { console.warn('[ui-store] 刷新内存态失败:', e.message); }
}

async function uiStoreInit() {
  try {
    const res = await fetch(`${UI_API}/snapshot`);
    if (!res.ok) return;
    const snap = await res.json();
    const serverHasData = (Array.isArray(snap.sessionsList) && snap.sessionsList.length > 0)
      || Object.values(snap.sessions || {}).some(m => Array.isArray(m) && m.length > 0)
      || (Array.isArray(snap.callHistory) && snap.callHistory.length > 0)
      || (Array.isArray(snap.callToday) && snap.callToday.length > 0);

    if (serverHasData) {
      // 服务端为准：覆盖本地缓存。渲染统一由 loadPersisted（await 本 Promise 后）执行，
      // 这里不碰 DOM，避免双路径竞态。
      adoptSnapshot(snap);
      return;
    }

    // 服务端为空 + 本地有数据 → 前端发起一次性迁移（后端拿不到 localStorage）
    const local = {
      sessionsList: listSessions(),
      sessions: {},
      currentSessionId: getCurrentSessionId(),
      callHistory: getCallHistory(),
      callToday: getCallTodayMessages(),
    };
    for (const s of local.sessionsList) {
      const msgs = getSessionMessages(s.id);
      if (msgs.length > 0) local.sessions[s.id] = msgs;
    }
    if (local.sessionsList.length || local.callHistory.length || local.callToday.length) {
      const r = await fetch(`${UI_API}/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(local),
      });
      if (r.ok) console.log('📦 localStorage 会话数据已迁移到服务端 ui-store');
    }
  } catch (e) {
    console.warn('[ui-store] 服务端不可达，localStorage 兜底:', e.message);
  } finally {
    uiStoreReady = true;
  }
}

// 暴露就绪 Promise：loadPersisted 会 await 它，保证读到的是 adopt 后的缓存
window.__uiStoreReady = uiStoreInit();

console.log('📂 call/sessions.js 已加载');
