// =================================================================
//  全局状态
// =================================================================
console.log('🔊 call-state.js 已加载');
const messages = [];
let isGenerating = false;

// ===== 持久化键 =====
const MSG_KEY    = 'guancheng-messages';
const L3_KEY     = 'guancheng-l3';
const MOOD_KEY   = 'guancheng-mood';

// ===== 用户活动感知 =====
let userActive = true;
let lastActiveTime = Date.now();
const OFFLINE_TIMEOUT = 180000; // 3分钟没活动算离线
let greetingCooldown = 0;       // 问候冷却（ms），防止多入口重复问候
const GREETING_COOLDOWN = 15000; // 15 秒内不重复问候
const onlineStatusEl = document.getElementById('onlineStatus');

// ===== 摄像头感知（轻量帧差）=====
let cameraStream = null;
let cameraCanvas = null;
let cameraCtx = null;
let lastFrameData = null;
let cameraTimer = null;
const CAMERA_CHECK_INTERVAL = 2000; // 2秒检测一次
const CAMERA_OFFLINE_THRESHOLD = 30000; // 30秒无变化 → 离线
const MOTION_THRESHOLD = 5000; // 像素差异阈值（0-65535）
let wasCameraPresent = false; // 上一次是否检测到人

// 检测帧是否有内容（非黑屏/非空白）
function frameHasContent(fd) {
  let brightPixels = 0;
  // 采样检测（每 64 个像素检测 1 个）
  for (let i = 0; i < fd.data.length; i += 256) {
    const r = fd.data[i], g = fd.data[i + 1], b = fd.data[i + 2];
    const brightness = (r + g + b) / 3;
    if (brightness > 25) brightPixels++;
  }
  // 如果超过 8% 的采样像素有亮度 → 认为有内容
  const totalSamples = Math.floor(fd.data.length / 256);
  return brightPixels > totalSamples * 0.08;
}

function updateActive() {
  const now = Date.now();
  if (now - lastActiveTime > OFFLINE_TIMEOUT) {
    // 用户回来了（离线 ≥3 分钟）
    updateOnlineStatus('online');
    if (callState === 'LISTENING' && now - greetingCooldown > GREETING_COOLDOWN) {
      greetingCooldown = now;
      playCameraGreeting(); // 用摄像头问候
    }
  }
  lastActiveTime = now;
  updateLastActive();
}

function updateOnlineStatus(status) {
  userActive = status === 'online';
  if (!onlineStatusEl) return;

  if (status === 'online') {
    onlineStatusEl.style.display = 'flex';
    onlineStatusEl.classList.add('visible');
    onlineStatusEl.classList.remove('offline');
    onlineStatusEl.querySelector('.status-text').textContent = '在线';
  } else {
    onlineStatusEl.classList.add('offline');
    onlineStatusEl.querySelector('.status-text').textContent = '离线';
    setTimeout(() => {
      if (!userActive) onlineStatusEl.classList.remove('visible');
    }, 2000);
  }
}

// 监听用户活动
document.addEventListener('mousemove', updateActive);
document.addEventListener('keydown', updateActive);
document.addEventListener('click', updateActive);

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    updateActive();
  }
});

// 定时检测离线状态
setInterval(() => {
  const inactive = Date.now() - lastActiveTime;
  if (inactive > OFFLINE_TIMEOUT && userActive) {
    userActive = false;
    updateOnlineStatus('offline');
  }
}, 30000);

// ===== 时间感知 =====
function getTimeContext() {
  const now = new Date();
  const hour = now.getHours();
  const weekday = now.getDay();
  const month = now.getMonth() + 1;
  const date = now.getDate();

  let period;
  if (hour >= 5 && hour < 9) period = '凌晨';
  else if (hour >= 9 && hour < 12) period = '早上';
  else if (hour >= 12 && hour < 14) period = '中午';
  else if (hour >= 14 && hour < 18) period = '下午';
  else if (hour >= 18 && hour < 22) period = '晚上';
  else period = '深夜';

  const specialDates = {
    '01-01': '元旦',
    '05-01': '劳动节',
    '06-01': '儿童节',
    '10-01': '国庆节',
    '05-04': '青年节',
  };
  const dateKey = `${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
  const specialDay = specialDates[dateKey] || null;

  return { period, hour, isWeekend: weekday === 0 || weekday === 6, specialDay, dateKey };
}

// ===== 重逢计算 =====
function computeReunionGap() {
  const stored = localStorage.getItem('guancheng-last-active');
  if (!stored) return Infinity;
  return (Date.now() - new Date(stored).getTime()) / 60000;
}

function updateLastActive() {
  localStorage.setItem('guancheng-last-active', new Date().toISOString());
}

// ===== 主动消息池 =====
function getProactiveMessage(context) {
  const { period, specialDay, reunionMinutes } = context;

  if (specialDay) {
    const pool = [
      `今天${specialDay}，`,
      `${specialDay}快乐。`,
    ];
    return pool[Math.floor(Math.random() * pool.length)];
  }

  if (reunionMinutes > 1440) {
    const pool = ['好久不见。', '走了这么久，回来了？', '嗯，你终于来了。'];
    return pool[Math.floor(Math.random() * pool.length)];
  } else if (reunionMinutes > 240) {
    const pool = ['嗯，你来了。', '回来了？', '走了挺久。'];
    return pool[Math.floor(Math.random() * pool.length)];
  } else if (reunionMinutes > 30) {
    const pool = ['嗯。', '你回来了。', '还在。'];
    return pool[Math.floor(Math.random() * pool.length)];
  }

  switch (period) {
    case '早上':
    case '中午':
      return ['早。', '醒了？', '早上好。'][Math.floor(Math.random() * 3)];
    case '下午':
      return ['在干嘛？', '下午好。', '还没忙完？'][Math.floor(Math.random() * 3)];
    case '晚上':
      return ['还没睡？', '在干嘛？', '今天怎么样？'][Math.floor(Math.random() * 3)];
    default:
      return ['还没睡？', '这么晚。', '嗯。'][Math.floor(Math.random() * 3)];
  }
}

// ===== 空闲主动循环 =====
const IDLE_PROACTIVE_DELAY = 8000;
const IDLE_PROACTIVE_INTERVAL = 45000;
const IDLE_ACTIVE_WINDOWS = [
  { start: 9, end: 12 },
  { start: 14, end: 17 },
  { start: 20, end: 23 },
];

let idleProactiveTimer = null;
let reunionGreetingShown = false;

function shouldProactivelySpeak() {
  const hour = new Date().getHours();
  const inWindow = IDLE_ACTIVE_WINDOWS.some(w => hour >= w.start && hour < w.end);
  if (!inWindow) return false;

  const input = document.getElementById('msgInput');
  if (document.activeElement === input) return false;

  // 最后一条是 assistant → 刚说过话，不重复搭话
  if (messages.length > 0 && messages[messages.length - 1].role === 'assistant') {
    return false;
  }

  // 距离上次主动搭话至少 15 秒，避免频繁打扰
  const lastProactive = parseInt(localStorage.getItem('guancheng-last-proactive') || '0', 10);
  if (Date.now() - lastProactive < 15 * 1000) {
    return false;
  }

  return true;
}

function markProactiveSpoken() {
  localStorage.setItem('guancheng-last-proactive', String(Date.now()));
}

async function doProactiveGreeting() {
  if (callState !== 'IDLE') return;
  if (greetingInProgress) return;
  if (Date.now() - greetingCooldown < GREETING_COOLDOWN) return; // 刚问候过，冷却中

  greetingCooldown = Date.now(); // 占坑，防止并发触发
  const timeCtx = getTimeContext();
  const reunionMinutes = computeReunionGap();

  // 重逢问候（只触发一次）
  if (reunionMinutes > 30 && !reunionGreetingShown) {
    reunionGreetingShown = true;
    greetingInProgress = true;
    const msg = getProactiveMessage({ ...timeCtx, reunionMinutes });

    messages.push({ role: 'assistant', content: msg });
    saveMessages();

    if (currentMode === 'call') {
      const div = document.createElement('div');
      div.className = 'subtitle-line assistant';
      div.textContent = msg;
      callSubtitle.appendChild(div);
      const cleanedMsg = stripMarkdownForSpeech(msg);
      if (cleanedMsg.length >= 2) ttsQueue.push(cleanedMsg);
      setCallState('SPEAKING');
      playNextTTS();
      waitForTTSComplete().then(() => {
        greetingInProgress = false;
        if (callState !== 'IDLE') startListening();
      });
    } else {
      addChatBubble('assistant', msg);
      greetingInProgress = false;
    }
    markProactiveSpoken();
    return;
  }

  // 普通主动搭话
  if (shouldProactivelySpeak()) {
    greetingInProgress = true;
    const msg = getProactiveMessage(timeCtx);

    messages.push({ role: 'assistant', content: msg });
    saveMessages();

    if (currentMode === 'call') {
      const div = document.createElement('div');
      div.className = 'subtitle-line assistant';
      div.textContent = msg;
      callSubtitle.appendChild(div);
      const cleanedMsg2 = stripMarkdownForSpeech(msg);
      if (cleanedMsg2.length >= 2) ttsQueue.push(cleanedMsg2);
      setCallState('SPEAKING');
      playNextTTS();
      waitForTTSComplete().then(() => {
        greetingInProgress = false;
        if (callState !== 'IDLE') startListening();
      });
    } else {
      addChatBubble('assistant', msg);
      greetingInProgress = false;
    }
  }
}

function startIdleProactiveLoop() {
  updateLastActive();
  setTimeout(() => {
    doProactiveGreeting();
    idleProactiveTimer = setInterval(doProactiveGreeting, IDLE_PROACTIVE_INTERVAL);
  }, IDLE_PROACTIVE_DELAY);
}

// ===== 摄像头感知逻辑 =====

async function startCameraSense() {
  if (cameraStream) return; // 已启动

  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { width: 160, height: 120, facingMode: 'user' }
    });

    // 隐藏的 video 元素（不显示预览）
    const video = document.createElement('video');
    video.srcObject = cameraStream;
    video.play();

    // 等待视频准备好
    await new Promise(resolve => {
      video.onloadedmetadata = () => {
        video.width = video.videoWidth;
        video.height = video.videoHeight;
        resolve();
      };
    });

    // 创建 canvas 用于截帧
    cameraCanvas = document.createElement('canvas');
    cameraCanvas.width = 160;
    cameraCanvas.height = 120;
    cameraCtx = cameraCanvas.getContext('2d', { willReadFrequently: true });

    console.log('📷 摄像头感知已启动（纯本地帧差，不上传）');
    cameraTimer = setInterval(checkMotion, CAMERA_CHECK_INTERVAL);

  } catch (err) {
    console.log('📷 摄像头权限被拒或不可用:', err.message);
    cameraStream = null;
  }
}

function stopCameraSense() {
  if (cameraTimer) {
    clearInterval(cameraTimer);
    cameraTimer = null;
  }
  if (cameraStream) {
    cameraStream.getTracks().forEach(t => t.stop());
    cameraStream = null;
  }
  cameraCanvas = null;
  cameraCtx = null;
  lastFrameData = null;
  wasCameraPresent = false;
}

function checkMotion() {
  if (!cameraStream || !cameraCtx || !cameraCanvas) return;

  try {
    // 截当前帧
    cameraCtx.drawImage(cameraStream, 0, 0, 160, 120);
  } catch (e) {
    // 视频流未就绪时静默跳过
    return;
  }
  const frameData = cameraCtx.getImageData(0, 0, 160, 120);

  if (lastFrameData) {
    // 计算像素差异
    let diff = 0;
    const curr = frameData.data;
    const prev = lastFrameData.data;

    // 采样检测（每 64 个像素检测 1 个，降低计算量）
    for (let i = 0; i < curr.length; i += 64) {
      diff += Math.abs(curr[i] - prev[i]); // R 通道差异
    }

    const hasMotion = diff > MOTION_THRESHOLD;
    const hasContent = frameHasContent(frameData);

    if (hasMotion && !wasCameraPresent) {
      // 之前没人，现在有人 → 欢迎回来
      wasCameraPresent = true;
      console.log('📷 检测到有人出现（运动触发）');
      updateOnlineStatus('online');
      if (Date.now() - greetingCooldown > GREETING_COOLDOWN) {
        greetingCooldown = Date.now();
        playCameraGreeting();
      }
    } else if (!hasMotion && wasCameraPresent) {
      // 之前有人，现在没人 → 开始计时
      wasCameraPresent = false;
      console.log('📷 检测到可能离开');
    } else if (hasMotion && wasCameraPresent) {
      // 持续有人且在动 → 更新活动时间
      updateActive();
    } else if (!hasMotion && !wasCameraPresent && hasContent) {
      // 没人被标记但帧有内容 → 用户已经在画面里了（静坐）
      wasCameraPresent = true;
      console.log('📷 检测到人在画面（静态存在）');
      updateOnlineStatus('online');
      if (Date.now() - greetingCooldown > GREETING_COOLDOWN) {
        greetingCooldown = Date.now();
        playCameraGreeting();
      }
    }
  }

  lastFrameData = frameData;
}

// 摄像头感知问候（用户回来时触发）
async function playCameraGreeting() {
  if (callState !== 'LISTENING') return;

  const recentText = messages.map(m => m.content).join(' ').slice(-100);
  const lang = detectLang(recentText) || 'zh';

  const prompt = lang === 'en'
    ? `[You sense they just came back. Short greeting, 1-2 sentences. Natural.]`
    : `[你感觉到他回来了。简短自然地打个招呼，1-2句。]`;

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], mode: 'call', skipL3: true })
    });

    if (!res.ok) return;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let fullText = '', buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (raw === '[DONE]') continue;
        const data = JSON.parse(raw);
        if (data.type === 'text') fullText += data.content;
      }
    }

    if (fullText.trim()) {
      const cleaned = stripMarkdownForSpeech(fullText.trim());
      if (cleaned.length >= 2) {
        ttsQueue.push(cleaned);
        ensureTTSRunning();
      }
    }
  } catch (err) {
    console.error('Camera greeting error:', err);
  }
}

// ===== 加载历史消息（优先从后端 L3 加载，与 CLI 对齐）=====
async function loadPersisted() {
  try {
    // 先从后端加载 L3 历史（与 CLI 共享）
    const res = await fetch('/api/history');
    if (res.ok) {
      const history = await res.json();
      // 只保留有合法 role 的消息，过滤掉 Obsidian 导入的非对话条目
      const valid = history.filter(h => h.role === 'user' || h.role === 'assistant');
      if (valid.length > 0) {
        messages.push(...valid);
        console.log(`📜 已从后端加载 ${valid.length} 条历史消息`);
        if (typeof renderPersistedMessages === 'function') renderPersistedMessages();
        return;
      }
    }
  } catch (e) { console.log('loadHistory failed:', e); }

  // 降级：从 localStorage 加载
  try {
    const saved = localStorage.getItem(MSG_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      // 同样过滤非法 role
      const valid = parsed.filter(m => m.role === 'user' || m.role === 'assistant');
      messages.push(...valid);
      if (typeof renderPersistedMessages === 'function') renderPersistedMessages();
    }
  } catch (e) { console.log('loadPersisted failed:', e); }
}
loadPersisted();

// ===== 保存消息 =====
function saveMessages() {
  try { localStorage.setItem(MSG_KEY, JSON.stringify(messages)); } catch (e) {}
}

// 情绪状态（驱动 TTS 参数 + Canvas）
const currentMood = {
  type: '平静',
  score: 50,
  rate: 0.95,
  volume: 55,
};

// 情绪衰减：每次新对话启动时降低 30%
function decayMood() {
  try {
    const saved = localStorage.getItem(MOOD_KEY);
    if (saved) {
      const m = JSON.parse(saved);
      m.score = Math.round(m.score * 0.7);
      if (m.score < 20) m.score = 20;
      localStorage.setItem(MOOD_KEY, JSON.stringify(m));
      Object.assign(currentMood, m);
    }
  } catch (e) {}
}

// ===== 对话结束处理 =====
async function postRoundProcess(userText, aiText) {
  // TODO: 情绪引擎和 L3 提取后续接入
}

// =================================================================
//  通话状态机
// =================================================================
const avatarWrap  = document.getElementById('avatarWrap');
const callStatus  = document.getElementById('callStatus');
const callSubtitle = document.getElementById('callSubtitle');
const hangupBtn   = document.getElementById('hangupBtn');
let callState     = 'IDLE';
let greetingInProgress = false; // 防止问候语重复触发
let recognition   = null; // 废弃，保留引用防止其他代码报错
let isRecording   = false;
let restartAttempts = 0;
let mediaRecorder  = null;
let audioChunks    = [];
let recordingStream = null;
let recordingTimer = null;
const MAX_RECORD_MS = 8000; // 最长录 8 秒自动停止
let ttsQueue      = [];
let ttsPlaying    = false;
let currentAudio  = null;

// ===== 打断（barge-in）— 观澄说话时监听用户开口 =====
let bargeStream = null;
let bargeAudioCtx = null;
let bargeAnalyser = null;
let bargeRaf = null;
let bargeArmedAt = 0;
const BARGE_ENABLED = false;       // 打断总开关：当前环境回声消除不可靠，观澄把自己说话声误判成"用户开口"，默认关闭
const BARGE_THRESHOLD = 0.08;      // 用户开口的 RMS 阈值（0-1），越大越不敏感；回声明显时调大
const BARGE_SETTLE_MS = 300;       // 说话开始后 N 毫秒内不触发，让回声消除稳定
const BARGE_CONSECUTIVE = 4;       // 连续 N 帧（约 66ms）超阈值才算开口，过滤 TTS 回声毛刺
let abortCurrentTTS = null;        // 当前 TTS 的中止函数，stopSpeaking 调用，避免被打断的 TTS 卡 30s

const STATE_CLASSES = {
  IDLE: 'state-idle', LISTENING: 'state-listening',
  PROCESSING: 'state-processing', SPEAKING: 'state-speaking'
};
const STATE_TEXT = {
  IDLE: '轻触墨迹开始', LISTENING: '正在听...',
  PROCESSING: '墨在晕染...', SPEAKING: '观澄在说...'
};

function setCallState(state) {
  callState = state;
  Object.values(STATE_CLASSES).forEach(c => avatarWrap.classList.remove(c));
  avatarWrap.classList.add(STATE_CLASSES[state]);
  setInkState(state);
  callStatus.textContent = STATE_TEXT[state];
  // 同步 Mini 墨迹状态
  miniInkState = state;
  // 状态驱动打断监听：SPEAKING 武装，其余状态解除
  if (state === 'SPEAKING') armBargeIn(); else disarmBargeIn();
}

let audioUnlocked = false;
function unlockAudio() {
  if (audioUnlocked) return;
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) {
      const ctx = new AudioContext();
      if (ctx.state === 'suspended') ctx.resume();
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf; src.connect(ctx.destination); src.start(0);
      src.onended = () => ctx.close();
    }
    audioUnlocked = true;
  } catch (e) { console.log('Audio unlock failed:', e); }
}

let confidantData = null;

// 页面加载时获取知己档案
(async function loadConfidant() {
  try {
    const res = await fetch('/api/confidant');
    if (res.ok) confidantData = await res.json();
  } catch (e) { console.log('Confidant load failed:', e); }
})();

async function playGreeting(callback) {
  if (greetingInProgress) return;       // 防重入：已经在打招呼了就不重复触发
  greetingInProgress = true;
  setCallState('PROCESSING');
  callSubtitle.innerHTML = '';

  // 检测最近的语言
  const recentText = messages.map(m => m.content).join(' ').slice(-200);
  const lang = recentText.trim() ? detectLang(recentText) : 'zh';

  // 构建自然问候
  const hour = new Date().getHours();
  const timeHint = hour < 12 ? '上午' : hour < 18 ? '下午' : '晚上';

  // 如果有历史对话，基于上次对话内容自然衔接
  const lastTopic = recentText.slice(-80);
  const greetingPrompt = lastTopic.trim()
    ? lang === 'en'
      ? `[It's ${timeHint}. Someone you know just came back. Last you talked about: "${lastTopic}". Greet them naturally — like picking up where you left off. 1-2 sentences. Don't ask "how are you" like a script.]`
      : `[${timeHint}了，你回来了。上次聊到：${lastTopic}。像接话一样自然地打个招呼，1-2句。别像客服一样问"在吗"、"你好"。]`
    : lang === 'en'
      ? `[It's ${timeHint}. Someone you know just arrived. Greet them like a friend — short, natural, a little dry. 1-2 lines. Don't ask "how are you".]`
      : `[${timeHint}了，你来了。像朋友一样打个招呼，1-2句，轻松自然点。别问"在吗"。]`;

  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: greetingPrompt }], mode: 'call', skipL3: true })
    });
    if (!res.ok) throw new Error('Greeting failed');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let greeting = '', buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (raw === '[DONE]') continue;
        const data = JSON.parse(raw);
        if (data.type === 'text') greeting += data.content;
      }
    }

    const msg = greeting.trim() || (lang === 'en' ? 'Mm. You back.' : '嗯，你来了。');
    const div = document.createElement('div');
    div.className = 'subtitle-line assistant';
    div.textContent = msg;
    callSubtitle.appendChild(div);

    if (callState === 'IDLE') { greetingInProgress = false; return; } // 生成期间被挂断，丢弃迟到的问候
    const cleanedGreeting = stripMarkdownForSpeech(msg);
    if (cleanedGreeting.length >= 2) ttsQueue.push(cleanedGreeting);
    setCallState('SPEAKING');
    playNextTTS();

    waitForTTSComplete().then(() => { greetingInProgress = false; callback(); });
  } catch (e) {
    console.error('Greeting error:', e);
    const fallback = lang === 'en' ? 'You. Took your time.' : '嗯，你终于来了。';
    const div = document.createElement('div');
    div.className = 'subtitle-line assistant';
    div.textContent = fallback;
    callSubtitle.appendChild(div);
    if (callState === 'IDLE') { greetingInProgress = false; return; } // 生成期间被挂断，丢弃迟到的问候
    const cleanedFallback = stripMarkdownForSpeech(fallback);
    if (cleanedFallback.length >= 2) ttsQueue.push(cleanedFallback);
    setCallState('SPEAKING');
    playNextTTS();
    waitForTTSComplete().then(() => { greetingInProgress = false; callback(); });
  }
}

function startCall() {
  console.log('📞 startCall 触发, callState:', callState);
  if (callState !== 'IDLE') return;        // 已经在通话中，不重复启动
  if (greetingInProgress) return;          // 问候语进行中，不重复触发
  unlockAudio();
  decayMood(); // 情绪衰减
  hangupBtn.classList.add('active');
  hangupBtn.innerHTML = '&#9742;';
  hangupBtn.title = '挂断';
  playGreeting(() => { if (callState !== 'IDLE') startListening(); });
}

function hangup() {
  stopRecording(); stopSpeaking();
  stopSilenceTimer(); stopCameraSense(); // 停止摄像头
  ttsQueue = []; ttsPlaying = false; restartAttempts = 0;
  greetingInProgress = false;
  if (currentAudio) { currentAudio.pause(); currentAudio = null; }
  setCallState('IDLE');
  hangupBtn.classList.remove('active');
  hangupBtn.innerHTML = '&#9743;';
  hangupBtn.title = '接听';
  callSubtitle.innerHTML = '';
}

function startListening() {
  console.log('🔊 startListening 调用 callState:', callState, 'isRecording:', isRecording);

  // 打断/结束场景：观澄在说或在想，用户要开口 → 先彻底停掉正在播的音频，再过渡到倾听
  if (callState === 'SPEAKING' || callState === 'PROCESSING') {
    stopSpeaking();
    setCallState('LISTENING');
  }
  if (callState !== 'IDLE' && callState !== 'LISTENING') return;

  // 如果已经在录，先停掉（防重入）
  if (isRecording) {
    stopRecording();
    return;
  }

  startVoiceRecording();
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch (e) {}
  }
  if (recordingStream) {
    recordingStream.getTracks().forEach(t => t.stop());
    recordingStream = null;
  }
  if (recordingTimer) { clearTimeout(recordingTimer); recordingTimer = null; }
  isRecording = false;
  stopSilenceTimer();
}

function delayedStartListening(delay = 600) {
  setTimeout(() => {
    if (currentMode === 'call' && (callState === 'SPEAKING' || callState === 'PROCESSING')) {
      startListening();
    }
  }, delay);
}

function stopSpeaking() {
  // 立即中止当前 TTS 的 promise，避免它挂 30s 导致队列停摆、新音与旧音叠加（叠音）
  if (abortCurrentTTS) { try { abortCurrentTTS(); } catch (e) {} abortCurrentTTS = null; }
  if (currentAudio) { currentAudio.pause(); currentAudio = null; }
  ttsQueue = []; ttsPlaying = false;
  stopSilenceTimer();
}

// =================================================================
//  打断（barge-in）— 观澄说话时监听用户开口，一开口就停下听
// =================================================================
function armBargeIn() {
  disarmBargeIn();
  if (!BARGE_ENABLED) return;   // 打断已关闭：回声消除不可靠时，观澄会自己打断自己
  bargeArmedAt = Date.now();
  if (!navigator.mediaDevices?.getUserMedia) return;

  navigator.mediaDevices.getUserMedia({
    audio: { sampleRate: 16000, channelCount: 1, echoCancellation: true, noiseSuppression: true }
  }).then(stream => {
    if (callState !== 'SPEAKING') { stream.getTracks().forEach(t => t.stop()); return; }
    bargeStream = stream;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) { stream.getTracks().forEach(t => t.stop()); bargeStream = null; return; }
    bargeAudioCtx = new Ctx();
    const src = bargeAudioCtx.createMediaStreamSource(stream);
    bargeAnalyser = bargeAudioCtx.createAnalyser();
    bargeAnalyser.fftSize = 512;
    src.connect(bargeAnalyser);

    const data = new Uint8Array(bargeAnalyser.fftSize);
    let bargeHits = 0; // 连续超阈值帧计数
    const check = () => {
      if (callState !== 'SPEAKING' || !bargeAnalyser) { disarmBargeIn(); return; }
      // 说话刚开始的窗口内不触发，让回声消除稳定
      if (Date.now() - bargeArmedAt < BARGE_SETTLE_MS) { bargeRaf = requestAnimationFrame(check); return; }
      bargeAnalyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
      const rms = Math.sqrt(sum / data.length);
      if (rms > BARGE_THRESHOLD) {
        // 持续超阈值才触发：过滤 TTS 回声/环境噪音的单帧毛刺（实测观澄会打断自己）
        bargeHits++;
        if (bargeHits >= BARGE_CONSECUTIVE) {
          bargeHits = 0;
          const streamToRecord = bargeStream;
          bargeStream = null; bargeAnalyser = null;
          if (bargeAudioCtx) { try { bargeAudioCtx.close(); } catch (e) {} bargeAudioCtx = null; }
          if (bargeRaf) { cancelAnimationFrame(bargeRaf); bargeRaf = null; }
          interruptForUser(streamToRecord);
          return;
        }
      } else {
        bargeHits = 0;
      }
      bargeRaf = requestAnimationFrame(check);
    };
    bargeRaf = requestAnimationFrame(check);
  }).catch(() => { /* 无麦克风权限则无打断能力，静默降级 */ });
}

function disarmBargeIn() {
  if (bargeRaf) { cancelAnimationFrame(bargeRaf); bargeRaf = null; }
  if (bargeAudioCtx) { try { bargeAudioCtx.close(); } catch (e) {} bargeAudioCtx = null; }
  bargeAnalyser = null;
  if (bargeStream) { bargeStream.getTracks().forEach(t => t.stop()); bargeStream = null; }
}

function interruptForUser(stream) {
  console.log('🖐️ 打断：用户开口');
  stopSpeaking();                // 停当前音频 + 清队列
  setCallState('LISTENING');
  startVoiceRecording(stream);   // 复用现成的流，直接录用户的话
}

function setProcessing() { stopRecording(); setCallState('PROCESSING'); }
function setSpeaking()   { setCallState('SPEAKING'); }

// =================================================================
//  主动搭话 — 沉默太久观澄自己开口
// =================================================================
let silenceTimer = null;
const SILENCE_SECONDS = 30; // 30 秒没人说话就主动接话

function startSilenceTimer() {
  stopSilenceTimer();
  silenceTimer = setTimeout(() => {
    if (callState !== 'LISTENING') return;
    sendProactiveMessage();
  }, SILENCE_SECONDS * 1000);
}

function stopSilenceTimer() {
  if (silenceTimer) { clearTimeout(silenceTimer); silenceTimer = null; }
}

async function sendProactiveMessage() {
  stopRecording();
  setCallState('PROCESSING');

  // 根据最近的对话判断语言
  const recentText = messages.map(m => m.content).join(' ').slice(-200);
  const lang = recentText.trim() ? detectLang(recentText) : 'zh';

  // 提取最近聊过的话题关键词
  const recentTopics = recentText.slice(-120).replace(/[。！？.!?]/g, '').trim();
  const langName = lang === 'en' ? 'English' : '中文';
  const silenceHint = lang === 'en'
    ? `(Brief natural follow-up in ${langName}, referencing something from recent chat. No mention of silence.)`
    : `(用${langName}自然接一句，基于刚才聊的内容。别提"沉默"、"安静")`;

  const prompt = [
    ...messages,
    { role: 'user', content: `${silenceHint}\n\n最近：${recentTopics}` }
  ];

  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: prompt, mode: 'call', skipL3: true })
    });
    if (!res.ok) throw new Error('请求失败');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let fullText = '', buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (raw === '[DONE]') continue;
        const data = JSON.parse(raw);
        if (data.type === 'text') {
          fullText += data.content;
          updateStreamingSubtitle(fullText);
        }
      }
    }

    if (fullText.trim()) {
      setSpeaking();
      const cleaned = stripMarkdownForSpeech(fullText.trim());
      if (cleaned.length >= 2) {
        ttsQueue.push(cleaned);
        ensureTTSRunning();
      }
      // 播完继续听
      waitForTTSComplete().then(() => delayedStartListening());
    } else {
      delayedStartListening(300);
    }
  } catch (err) {
    console.error('Proactive error:', err);
    delayedStartListening(500);
  }
}

// =================================================================
//  语音识别 — MediaRecorder + StepFun ASR（替代浏览器 SpeechRecognition）
// =================================================================

let recLog = []; // 保留用于诊断

async function startVoiceRecording(existingStream) {
  if (isRecording) return;

  try {
    // 打断时复用现成的流，否则请求新的麦克风权限
    let stream = existingStream || null;
    if (!stream) {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { sampleRate: 16000, channelCount: 1, echoCancellation: true }
      });
    }
    recordingStream = stream;

    // 创建 MediaRecorder（webm 格式）
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : 'audio/webm';
    mediaRecorder = new MediaRecorder(stream, { mimeType });
    audioChunks = [];

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) audioChunks.push(e.data);
    };

    mediaRecorder.onstop = async () => {
      // 挂断后不再处理录音结果，防止通话复活
      if (callState === 'IDLE') return;
      const blob = new Blob(audioChunks, { type: 'audio/webm' });
      audioChunks = [];
      isRecording = false;
      setCallState('PROCESSING');

      try {
        const text = await sendToASR(blob);
        if (text && text.trim()) {
          addSubtitle('user', text.trim());
          await sendVoiceMessage(text.trim());
        } else {
          callSubtitle.innerHTML = '';
          setCallState('LISTENING');
          // 不再自动重录，等待用户再次说话
        }
      } catch (err) {
        console.error('🎤 ASR 失败:', err);
        callSubtitle.innerHTML = '<div class="subtitle-line assistant" style="color:rgba(180,60,40,0.5)">没听清，再说一次</div>';
        setCallState('LISTENING');
        // 不再自动重录，避免死循环
      }

      // 清理
      stream.getTracks().forEach(t => t.stop());
      recordingStream = null;
    };

    // 开始录音
    mediaRecorder.start(100); // 每 100ms 产出一块数据
    isRecording = true;
    setCallState('LISTENING');
    startSilenceTimer();

    // 最长录 8 秒自动停止
    recordingTimer = setTimeout(() => {
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        console.log('🎤 录音超时，自动停止');
        mediaRecorder.stop();
      }
    }, MAX_RECORD_MS);

    console.log('🎤 开始录音 (webm/opus)');
    recLog.push({ time: Date.now(), event: 'start' });

  } catch (err) {
    console.error('🎤 麦克风启动失败:', err);
    if (err.name === 'NotAllowedError') {
      callStatus.textContent = '请允许麦克风权限后刷新页面';
    } else {
      callStatus.textContent = '麦克风启动失败: ' + err.message;
    }
    setCallState('IDLE');
  }
}

async function sendToASR(blob) {
  // 转 base64 通过 JSON 发送（绕过 multipart 解析问题）
  const reader = new FileReader();
  const base64 = await new Promise((resolve, reject) => {
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });

  const res = await fetch('/api/asr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audio: base64, mimeType: blob.type || 'audio/webm' }),
  });

  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || `ASR 错误: ${res.status}`);
  }

  const result = await res.json();
  let text = (result.text || '').trim();
  console.log(`🎤 ASR 结果: "${text}"`);

  // 过滤无效识别：过短、明显乱码、无意义重复
  const isGarbage = !text || text.length < 2 ||
    /(.)\1{4,}/.test(text) ||            // 同一字重复 5+ 次
    /[^\u4e00-\u9fff\u3000-\u303f\uff00-\uffefa-zA-Z0-9\s，。！？、；：""''…—\-\.,\?!;:\u2018\u2019\u201c\u201d]/.test(text); // 含大量生僻/乱码字符
  if (isGarbage) {
    console.warn(`🎤 ASR 过滤乱码: "${text}"`);
    text = '';
  }
  return text;
}

function addSubtitle(role, text) {
  const div = document.createElement('div');
  div.className = 'subtitle-line ' + role;
  div.textContent = (role === 'user' ? '你说：' : '观澄：') + text;
  callSubtitle.innerHTML = '';
  callSubtitle.appendChild(div);
}

function updateStreamingSubtitle(text) {
  let div = callSubtitle.querySelector('.streaming');
  if (!div) {
    callSubtitle.innerHTML = '';
    div = document.createElement('div');
    div.className = 'subtitle-line assistant streaming';
    callSubtitle.appendChild(div);
  }
  // 字幕只显示最后一句，防止超出固定高度
  const sentences = text.split(/[。！？；\n]/);
  const last = sentences.filter(s => s.trim()).pop() || text;
  div.textContent = '观澄：' + last;
}

function showInterimSubtitle(text) {
  let div = callSubtitle.querySelector('.interim');
  if (!div) {
    div = document.createElement('div');
    div.className = 'subtitle-line user interim';
    div.style.opacity = '0.5';
    callSubtitle.innerHTML = '';
    callSubtitle.appendChild(div);
  }
  div.textContent = '正在听：' + text;
}

// =================================================================
//  发送语音消息给 AI
// =================================================================
async function sendVoiceMessage(text) {
  messages.push({ role: 'user', content: text });
  saveMessages();
  isGenerating = true;
  try {
    setProcessing();
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, mode: 'call', mood: currentMood })
    });
    if (!res.ok) throw new Error('请求失败');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let fullText = '', buffer = '', spokenLen = 0;
    let firstChunk = true;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (raw === '[DONE]') continue;
        const data = JSON.parse(raw);
        if (data.type === 'text') {
          fullText += data.content;
          if (currentMode === 'call') updateStreamingSubtitle(fullText);
          if (firstChunk) { firstChunk = false; setSpeaking(); }
          const newPart = fullText.slice(spokenLen);
          const sentences = extractSentences(newPart);
          if (sentences.length > 0) {
            sentences.forEach(s => {
              const cleaned = stripMarkdownForSpeech(s);
              // 去重：跳过与队列最后一项高度重复的句子（模型偶尔自我重复）
              const last = ttsQueue[ttsQueue.length - 1];
              if (cleaned.length >= 6 && (!last || !isSimilar(last, cleaned))) {
                ttsQueue.push(cleaned);
              }
            });
            spokenLen += sentences.join('').length;
            ensureTTSRunning();
          }
        } else if (data.type === 'error') {
          updateStreamingSubtitle(fullText + data.content);
        }
      }
    }

    const remaining = fullText.slice(spokenLen).trim();
    if (remaining) {
      const cleaned = stripMarkdownForSpeech(remaining);
      if (cleaned.length >= 6) ttsQueue.push(cleaned);
      ensureTTSRunning();
    }
    if (fullText) {
      messages.push({ role: 'assistant', content: fullText });
      saveMessages();
    }

    waitForTTSComplete().then(() => {
      if (fullText) postRoundProcess(text, fullText); // 对话结束处理
      delayedStartListening();
    });
  } catch (err) {
    console.error('Chat error:', err);
    updateStreamingSubtitle('墨迹暂散...');
    setTimeout(() => {
      if (currentMode === 'call' && callState !== 'IDLE') startListening();
    }, 2000);
  }
  isGenerating = false;
}

function extractSentences(text) {
  const sentences = [];
  let buf = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    buf += ch;
    const isCjkEnd = '。！？；…\n'.includes(ch);
    // 英文句号：后面必须是空格或换行或结尾才算句末（排除 e.g. 这类缩写）
    const isEnPeriod = ch === '.' && (i + 1 >= text.length || /[\s\n]/.test(text[i + 1]));
    if (isCjkEnd || isEnPeriod) {
      const s = buf.trim();
      // 有效字符 = 中文/字母/数字，排除标点和 markdown 语法符号（* # > - + 1. 编号等）
      const contentChars = s.replace(/[。！？；…、，,.:;!?'"\-—()（）\[\]【】\s\n\r#*>=+<>/\\|~`]/g, '');
      if (s && contentChars.length >= 6) {
        sentences.push(s);
      } else if (contentChars.length > 0) {
        // 太短的句子留下来跟后面的合并
        buf = s;  // 保留，不 push
        continue;
      }
      buf = '';
    }
  }
  // 缓冲区超过 120 字时强制送出
  const s = buf.trim();
  const cc = s.replace(/[。！？；…、，,.:;!?'"\-—()（）\[\]【】\s\n\r#*>=+<>/\\|~`]/g, '');
  if (s && cc.length >= 6) sentences.push(s);
  return sentences;
}

// =================================================================
//  TTS 队列 — 单一驱动源：onended → playNextTTS
//  不递归、不自调、不竞态
// =================================================================
function detectContextType(input) {
  if (!input || typeof input !== 'string') return 'normal';
  const emotionalKw = ['难受', '崩', '孤独', '痛', '哭', '伤', '烦', '累', '怕',
    '焦虑', '不开心', '难过', '崩溃', '绝望', '无助', '委屈', '心累', '压抑', '窒息',
    '失恋', '分手', '表白', '失败'];
  return emotionalKw.some(k => input.includes(k)) ? 'emotional' : 'normal';
}

function detectLang(text) {
  if (!text || typeof text !== 'string') return 'zh';
  let cjk = 0, ascii = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const code = ch.charCodeAt(0);
    if ((code >= 0x4E00 && code <= 0x9FFF) || (code >= 0x3400 && code <= 0x4DBF)) cjk++;
    else if ((code >= 0x41 && code <= 0x7A) || (code >= 0x61 && code <= 0x7A)) ascii++;
  }
  if (cjk === 0 && ascii === 0) return 'zh';
  return ascii > cjk * 2 ? 'en' : 'zh';
}

/** 启动队列：只在空闲时触发；音频播放完毕后 onended 会调这个继续 */
function playNextTTS() {
  if (ttsPlaying) return;           // 正在播，不抢
  if (ttsQueue.length === 0) return; // 队列空，停
  ttsPlaying = true;
  const text = ttsQueue.shift();
  console.log('🔊 TTS 播放:', text.slice(0, 40));

  // DashScope TTS
  playDashScopeTTS(text).catch(e => {
    console.warn('⚠️ DashScope TTS 失败:', e.message);
  }).finally(() => {
    ttsPlaying = false;
    // 只有队列里还有东西时才继续播；避免重复触发
    if (ttsQueue.length > 0) {
      setTimeout(() => playNextTTS(), 150);
    }
  });
}

/** 从外部推句子进来时调用（不触发竞态，只是安全地启动队列） */
function ensureTTSRunning() {
  if (!ttsPlaying && ttsQueue.length > 0) playNextTTS();
}

// 简单相似度：两句话公共子串占比 ≥ 70% 视为重复（防止模型自我重复）
function isSimilar(a, b) {
  const s = (x) => x.replace(/\s/g, '');
  const A = s(a), B = s(b);
  if (A.length < 4 || B.length < 4) return false;
  // 快速判断：短的是长的子串 → 高度重复
  if (A.includes(B) || B.includes(A)) return true;
  // 计算最长公共子序列近似
  const shorter = A.length < B.length ? A : B;
  const longer = A.length < B.length ? B : A;
  let maxLen = 0;
  for (let len = shorter.length; len >= 4; len--) {
    for (let i = 0; i <= shorter.length - len; i++) {
      if (longer.includes(shorter.slice(i, i + len))) {
        maxLen = len; break;
      }
    }
    if (maxLen > 0) break;
  }
  return maxLen / shorter.length >= 0.7;
}

/** 去掉语音朗读时的 Markdown 标记（与 lib/speech.js 同逻辑的内联副本） */
function stripMarkdownForSpeech(text) {
  return String(text || '')
    // 链接（先于括号规则，避免 (url) 先被剥掉剩孤儿 [text]
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/```[\s\S]*?```/g, ' ')     // 代码块
    .replace(/`([^`]*)`/g, '$1')          // 行内代码
    .replace(/（[^）]*）/g, '')           // 全角括号注释
    .replace(/\([^)]*\)/g, '')            // 半角括号
    .replace(/\|/g, '')                   // 表格竖线
    .replace(/^#{1,6}\s*/gm, '')          // 标题
    .replace(/\*\*([^*]*)\*\*/g, '$1')    // 加粗
    .replace(/\*([^*]*)\*/g, '$1')        // 斜体
    .replace(/^[-*+]\s+/gm, '')           // 无序列表
    .replace(/^\d+[.、]\s*/gm, '')        // 有序列表
    .replace(/^>\s*/gm, '')               // 引用
    .replace(/[\[\]]/g, '')               // 残余方括号
    .replace(/\s+/g, ' ')
    .trim();
}

/** 长文本切片：TTS 单次合成上限，避免 DashScope 长文本合成超过 30s 超时（实测 1MB 大段超时） */
function splitLongText(text, max = 150) {
  const s = String(text || '').trim();
  if (s.length <= max) return [s];
  const parts = [];
  for (let i = 0; i < s.length; i += max) parts.push(s.slice(i, i + max));
  return parts;
}

function playDashScopeTTS(text) {
  return new Promise((resolve, reject) => {
    const cleanText = stripMarkdownForSpeech(text);
    if (!cleanText.trim() || cleanText.length < 2) { resolve(); return; }

    // 长文本切片：本片只合成第一段，多余段推回队列尾部按顺序播
    const chunks = splitLongText(cleanText, 150);
    if (chunks.length > 1) {
      for (let i = 1; i < chunks.length; i++) ttsQueue.push(chunks[i]);
    }
    const sendText = chunks[0];

    // done / stopAudio 必须在 promise 执行器作用域内声明，
    // 超时回调才能读到；否则 30s 超时触发时抛 ReferenceError。
    let done = false;
    let timeout = null;
    let stopAudio = () => {}; // blob 拿到后由下方 then 赋值

    timeout = setTimeout(() => {
      if (!done) {
        done = true;
        stopAudio();
        reject(new Error('timeout 30s'));
      }
    }, 30000);

    fetch('/api/dashscope-tts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: sendText, rate: currentMood.rate, volume: currentMood.volume }),
    })
    .then(res => {
      console.log('TTS HTTP:', res.status, res.headers.get('content-type'));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.blob();
    })
    .then(blob => {
      if (done) return; // 超时已触发，丢弃迟到的响应
      console.log('TTS blob:', blob.size, 'bytes, type:', blob.type);
      if (!blob || blob.size < 100) {
        clearTimeout(timeout);
        resolve();
        return;
      }
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      currentAudio = audio;
      abortCurrentTTS = () => { if (done) return; done = true; stopAudio(); reject(new Error('aborted')); };

      const cleanup = () => {
        clearTimeout(timeout);
        URL.revokeObjectURL(url);
        if (currentAudio === audio) currentAudio = null;
        abortCurrentTTS = null;
      };
      stopAudio = () => {
        if (done) return;
        done = true;
        audio.pause();
        audio.src = '';
        cleanup();
      };

      audio.onended = () => {
        if (done) return;
        done = true;
        cleanup();
        resolve();
      };
      audio.onerror = () => {
        if (done) return;
        done = true;
        stopAudio();
        reject(new Error('audio play error'));
      };
      audio.play().catch(() => {
        if (done) return;
        done = true;
        stopAudio();
        reject(new Error('play() rejected'));
      });
    })
    .catch(err => { clearTimeout(timeout); reject(err); });
  });
}

function waitForTTSComplete() {
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      console.warn('⚠️ TTS 等待超时，优雅降级');
      ttsPlaying = false;
      // 不暴力清空队列，让 playNextTTS 自然处理剩余项
      resolve();
    }, 30000);

    const check = () => {
      if (!ttsPlaying && ttsQueue.length === 0) {
        clearTimeout(timeout);
        resolve();
      } else {
        setTimeout(check, 300);
      }
    };
    check();
  });
}

hangupBtn.addEventListener('click', () => {
  console.log('🖱️ hangupBtn 被点击, callState:', callState);
  if (callState === 'IDLE') startCall(); else hangup();
});

// ===== 启动主动循环 =====
startIdleProactiveLoop();
console.log('✅ call-state.js 初始化完成, hangupBtn:', hangupBtn);
