/**
 * call/state.js — 通话系统共享状态（唯一真相源）
 *
 * var 声明 → window 属性，跨文件可读可写（浏览器非模块脚本）。
 * 所有通话模块通过这些全局变量 + window.GCBus 事件总线通信。
 */

// ===== 消息 =====
var messages = [];
var isGenerating = false;

// ===== 持久化键 =====
var MSG_KEY = 'guancheng-messages';
var L3_KEY  = 'guancheng-l3';
var MOOD_KEY = 'guancheng-mood';
var FOCUS_LOCK_KEY = 'guancheng-focus-lock';

// ===== 模式选择器（mode-dock）=====
var FOCUS_OPTIONS = ['', '陪伴', '口语', '写作', '分析']; // '' = 自动

function getCurrentFocusLock() {
  try { return localStorage.getItem(FOCUS_LOCK_KEY) || ''; } catch (e) { return ''; }
}

function setCurrentFocusLock(focus) {
  try { localStorage.setItem(FOCUS_LOCK_KEY, focus); } catch (e) {}
}

function refreshModeDockUI() {
  const current = getCurrentFocusLock();
  const btns = document.querySelectorAll('.mode-dock-btn');
  btns.forEach(btn => {
    const val = btn.getAttribute('data-focus') || '';
    btn.classList.toggle('active', val === current);
  });
}

function initModeDock() {
  const dock = document.getElementById('modeDock');
  if (!dock) return;
  refreshModeDockUI();
  dock.addEventListener('click', (e) => {
    const btn = e.target.closest('.mode-dock-btn');
    if (!btn) return;
    const focus = btn.getAttribute('data-focus') || '';
    setCurrentFocusLock(focus);
    refreshModeDockUI();
  });
}

// 暴露到 window 供其他 call 模块读取
window.getCurrentFocusLock = getCurrentFocusLock;

// ===== 通话状态 =====
var callMachine       = GuanchengVoiceMachine.createMachine();
var callState         = callMachine.state;  // IDLE / LISTENING / PROCESSING / SPEAKING
var EV                = GuanchengVoiceMachine.EVENTS;  // 事件类型别名，供 call/ 各模块使用
var callGeneration    = 0;         // 代际计数：每轮通话/发言/打断递增，陈旧异步回调据此丢弃
var greetingInProgress = false;    // 防止问候重复触发
var greetingCooldown  = 0;         // 问候冷却（ms），防止多入口重复问候
var GREETING_COOLDOWN = 15000;     // 15 秒内不重复问候

// ===== 情绪（从 /api/heart 同步，收口双脑）=====
var currentMood = { type: 'calm', score: 50, rate: 0.95, volume: 55 };

// ===== TTS =====
var ttsQueue      = GuanchengVoiceQueue.createQueue();
var currentAudio  = null;
var abortCurrentTTS = null;       // 当前 TTS 的中止函数

// ===== 录音 =====
var recognition     = null;       // 废弃，保留引用防止其他代码报错
var isRecording     = false;
var restartAttempts = 0;
var mediaRecorder   = null;
var audioChunks     = [];
var recordingStream = null;
var recordingTimer  = null;
var MAX_RECORD_MS   = 30000;      // 最长录 30 秒自动停止

// ===== DOM 引用 =====
var avatarWrap  = document.getElementById('avatarWrap');
var callStatus  = document.getElementById('callStatus');
var callSubtitle = document.getElementById('callSubtitle');
var hangupBtn   = document.getElementById('hangupBtn');

// ===== 其他 =====
var confidantData = null;

// 事件总线（window.GCBus）由 voice/bus.js 挂载；当前 call/ 模块暂未接线，
// 待脑/耳/嘴/眼真正迁到「编排器决定、系统执行」时再通过 GCBus 通信。

// ===== 代际计数 =====
function bumpGeneration() { callGeneration++; }

// ===== 消息持久化（多会话，由 sessions.js 管理）=====
// 两条流分账（修复串台）：面对面消息（_callMode）只落 call-today，
// 工作台消息只落文字会话。此前整包 saveCurrentMessages(messages)，
// 通话内容会滚进工作台会话，切回来时两条流互相污染。
function saveMessages() {
  const isCall = (typeof currentMode !== 'undefined' && currentMode === 'call');
  if (isCall) {
    // 通话中：每轮实时写面对面当日记录（挂断时 archiveCallToday 归档）
    if (typeof saveCallTodayMessages === 'function') {
      saveCallTodayMessages(messages.filter(m => m._callMode));
      return;
    }
  } else if (typeof saveCurrentMessages === 'function') {
    saveCurrentMessages(messages.filter(m => !m._callMode));
    return;
  }
  // 降级：sessions.js 未加载时用旧方式
  try { localStorage.setItem(MSG_KEY, JSON.stringify(messages)); } catch (e) {}
}

async function loadPersisted() {
  // 先等服务端会话快照 adopt 完成，保证读到的 localStorage 是服务端版本
  if (typeof window.__uiStoreReady !== 'undefined') {
    try { await window.__uiStoreReady; } catch (e) {}
  }
  // 多会话模式：从当前 session 加载。
  // 空会话 = 新一天的白纸，就地结束——严禁跌落到下面的全局历史降级，
  // 否则昨天/更早的对话会被 /api/history 滚进今天的新框（"回滚混"的根源）
  if (typeof ensureSession === 'function') {
    const id = ensureSession();
    if (typeof getSessionMessages === 'function') {
      // 过滤掉历史脏数据里的面对面消息——它们属于 call-today，不属于工作台会话
      const sessionMsgs = getSessionMessages(id).filter(m => !m._callMode);
      if (sessionMsgs.length > 0) {
        messages.push(...sessionMsgs);
        console.log(`📜 从会话 ${id.slice(0,8)} 加载 ${sessionMsgs.length} 条消息`);
      }
      if (typeof renderPersistedMessages === 'function') renderPersistedMessages();
      return;
    }
  }

  // 降级：从后端加载
  try {
    const res = await fetch('/api/history');
    if (res.ok) {
      const history = await res.json();
      const valid = history.filter(h => h.role === 'user' || h.role === 'assistant');
      if (valid.length > 0) {
        messages.push(...valid);
        console.log(`📜 已从后端加载 ${valid.length} 条历史消息`);
        if (typeof renderPersistedMessages === 'function') renderPersistedMessages();
        return;
      }
    }
  } catch (e) { console.log('loadHistory failed:', e); }

  // 再降级：从旧 localStorage 加载
  try {
    const saved = localStorage.getItem(MSG_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      const valid = parsed.filter(m => m.role === 'user' || m.role === 'assistant');
      messages.push(...valid);
      if (typeof renderPersistedMessages === 'function') renderPersistedMessages();
    }
  } catch (e) { console.log('loadPersisted failed:', e); }
}

// ===== 情绪同步（从后端心跳读取，收口双脑）=====
async function syncMoodFromHeart() {
  try {
    const res = await fetch('/api/heart');
    if (!res.ok) return;
    const data = await res.json();
    if (data.state) {
      currentMood.type = data.state.type || 'calm';
      currentMood.score = data.state.score || 50;
    }
    if (data.ttsParams) {
      currentMood.rate = data.ttsParams.rate || 0.95;
      currentMood.volume = data.ttsParams.volume || 55;
    }
  } catch (e) { /* 静默，用默认值 */ }
}

// 废弃：decayMood 已被后端 heart.decay() 替代
function decayMood() {}

// ===== 对话结束处理 =====
async function postRoundProcess(userText, aiText) {
  // 后端 heart/agent 已接管情绪和 L3 提取，前端不再重复
}

// ===== 初始化 =====
// 推迟到 DOMContentLoaded：保证 sessions.js 已求值，loadPersisted 能 await
// 到 __uiStoreReady（服务端会话快照 adopt 完成后再读 localStorage）
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => { loadPersisted(); initModeDock(); });
} else {
  loadPersisted();
  initModeDock();
}

// 页面加载时获取知己档案
(async function loadConfidant() {
  try {
    const res = await fetch('/api/confidant');
    if (res.ok) confidantData = await res.json();
  } catch (e) { console.log('Confidant load failed:', e); }
})();

console.log('📦 call/state.js 已加载');
