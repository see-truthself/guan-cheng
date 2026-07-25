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
    userActive = true;
    updateOnlineStatus('online');
    if (callState === 'LISTENING') {
      playCameraGreeting(); // 用摄像头问候
    }
  }
  lastActiveTime = now;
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
      playCameraGreeting();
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
      playCameraGreeting();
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
      body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], mode: 'call' })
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
      ttsQueue.push(fullText.trim());
      ensureTTSRunning();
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
      if (history.length > 0) {
        messages.push(...history);
        console.log(`📜 已从后端加载 ${history.length} 条历史消息`);
        return;
      }
    }
  } catch (e) { console.log('loadHistory failed:', e); }

  // 降级：从 localStorage 加载
  try {
    const saved = localStorage.getItem(MSG_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      messages.push(...parsed);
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

// ===== 对话结束处理：情绪 + L3 =====
async function postRoundProcess(userText, aiText) {
  try {
    // 情绪分析
    const moodRes = await fetch('/api/mood', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userMessage: userText, aiReply: aiText }),
    });
    if (moodRes.ok) {
      const moodData = await moodRes.json();
      localStorage.setItem(MOOD_KEY, JSON.stringify(moodData));
      Object.assign(currentMood, moodData);
      if (typeof setInkMoodScore === 'function') setInkMoodScore(currentMood.score);
    }

    // L3 提取（低频高质）
    const extractRes = await fetch('/api/l3/extract', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userMessage: userText, aiReply: aiText }),
    });
    if (extractRes.ok) {
      const { should_save, entry } = await extractRes.json();
      if (should_save && entry) {
        await fetch('/api/confidant/l3', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ entry }),
        });
      }
    }
  } catch (e) { console.log('postRoundProcess failed:', e); }
}

// =================================================================
//  通话状态机
// =================================================================
const avatarWrap  = document.getElementById('avatarWrap');
const callStatus  = document.getElementById('callStatus');
const callSubtitle = document.getElementById('callSubtitle');
const hangupBtn   = document.getElementById('hangupBtn');
let callState     = 'IDLE';
let recognition   = null; // 废弃，保留引用防止其他代码报错
let isRecording   = false;
let restartAttempts = 0;
let mediaRecorder  = null;
let audioChunks    = [];
let recordingStream = null;
let recordingTimer = null;
const MAX_RECORD_MS = 8000; // 最长录 8 秒
let ttsQueue      = [];
let ttsPlaying    = false;
let currentAudio  = null;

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
      : `[${timeHint}了，他回来了。上次聊到：${lastTopic}。像接话一样自然地打个招呼，1-2句。别像客服一样问"在吗"、"你好"。]`
    : lang === 'en'
      ? `[It's ${timeHint}. Someone you know just arrived. Greet them like a friend — short, natural, a little dry. 1-2 lines. Don't ask "how are you".]`
      : `[${timeHint}了，他来了。像朋友一样打个招呼，1-2句，轻松自然点。别问"在吗"。]`;

  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: greetingPrompt }], mode: 'call' })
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

    ttsQueue.push(msg);
    setCallState('SPEAKING');
    playNextTTS();

    waitForTTSComplete().then(() => callback());
  } catch (e) {
    console.error('Greeting error:', e);
    const fallback = lang === 'en' ? 'You. Took your time.' : '嗯，你终于来了。';
    const div = document.createElement('div');
    div.className = 'subtitle-line assistant';
    div.textContent = fallback;
    callSubtitle.appendChild(div);
    ttsQueue.push(fallback);
    setCallState('SPEAKING');
    playNextTTS();
    waitForTTSComplete().then(() => callback());
  }
}

function startCall() {
  console.log('📞 startCall 触发, callState:', callState);
  if (callState !== 'IDLE') return;
  unlockAudio();
  decayMood(); // 情绪衰减
  hangupBtn.classList.add('active');
  hangupBtn.innerHTML = '&#9742;';
  startCameraSense(); // 启动摄像头感知
  playGreeting(() => { if (callState !== 'IDLE') startListening(); });
}

function hangup() {
  stopRecording(); stopSpeaking();
  stopSilenceTimer(); stopCameraSense(); // 停止摄像头
  ttsQueue = []; ttsPlaying = false; restartAttempts = 0;
  if (currentAudio) { currentAudio.pause(); currentAudio = null; }
  setCallState('IDLE');
  hangupBtn.classList.remove('active');
  hangupBtn.innerHTML = '&#9743;';
  callSubtitle.innerHTML = '';
}

function startListening() {
  console.log('🔊 startListening 调用 callState:', callState, 'isRecording:', isRecording);

  // 刚从 SPEAKING 转过来 → 允许过渡到 LISTENING
  if (callState === 'SPEAKING') {
    setCallState('LISTENING');
  }
  if (callState === 'PROCESSING') {
    stopSpeaking(); ttsQueue = []; ttsPlaying = false;
    if (currentAudio) { currentAudio.pause(); currentAudio = null; }
  }
  if (callState !== 'IDLE' && callState !== 'LISTENING') return;

  // 如果已经在录，先停掉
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
  if (currentAudio) { currentAudio.pause(); currentAudio = null; }
  ttsQueue = []; ttsPlaying = false;
  stopSilenceTimer();
}

function setProcessing() { stopRecording(); setCallState('PROCESSING'); }
function setSpeaking()   { setCallState('SPEAKING'); }

// =================================================================
//  主动搭话 — 沉默太久观澄自己开口
// =================================================================
let silenceTimer = null;
const SILENCE_SECONDS = 8; // 8秒没人说话就主动来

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
      body: JSON.stringify({ messages: prompt, mode: 'call' })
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
      ttsQueue.push(fullText.trim());
      ensureTTSRunning();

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

async function startVoiceRecording() {
  if (isRecording) return;

  try {
    // 请求麦克风权限
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { sampleRate: 16000, channelCount: 1, echoCancellation: true }
    });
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
        }
      } catch (err) {
        console.error('🎤 ASR 失败:', err);
        callSubtitle.innerHTML = '<div class="subtitle-line assistant" style="color:rgba(180,60,40,0.5)">没听清，再说一次</div>';
        setCallState('LISTENING');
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
  console.log(`🎤 ASR 结果: "${result.text}"`);
  return result.text;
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
            sentences.forEach(s => ttsQueue.push(s));
            spokenLen += sentences.join('').length;
            ensureTTSRunning();
          }
        } else if (data.type === 'error') {
          updateStreamingSubtitle(fullText + data.content);
        }
      }
    }

    const remaining = fullText.slice(spokenLen).trim();
    if (remaining) { ttsQueue.push(remaining); ensureTTSRunning(); }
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
    const isDelimiter = '。！？；\n!?'.includes(ch);
    const isEnglishPeriod = ch === '.' && (i + 1 >= text.length || text[i + 1] === ' ' || text[i + 1] === '\n');
    if (isDelimiter || isEnglishPeriod) {
      const s = buf.trim();
      // 至少包含 6 个有效字符（中文/英文字母）才发送，防止单词级碎片
      const contentChars = s.replace(/[。！？；…、，,.:;!?'"\-—()（）\[\]【】\s\n\r]/g, '');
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
  const cc = s.replace(/[。！？；…、，,.:;!?'"\-—()（）\[\]【】\s\n\r]/g, '');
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

  // DashScope 优先，失败降级浏览器
  playDashScopeTTS(text).catch(e => {
    console.warn('⚠️ DashScope TTS 失败，降级浏览器:', e.message, '| 文本:', text.slice(0, 30));
    return playBrowserTTS(text);
  }).finally(() => {
    // 音频播完后 → 释放锁 → 检查队列
    ttsPlaying = false;
    if (ttsQueue.length > 0) {
      // 小延迟防止浏览器音频资源未释放干净
      setTimeout(() => playNextTTS(), 150);
    }
  });
}

/** 从外部推句子进来时调用（不触发竞态，只是安全地启动队列） */
function ensureTTSRunning() {
  if (!ttsPlaying && ttsQueue.length > 0) playNextTTS();
}

function playBrowserTTS(text) {
  return new Promise((resolve) => {
    if (!window.speechSynthesis) { resolve(); return; }
    const cleanText = text.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim();
    if (!cleanText || cleanText.length < 2) { resolve(); return; }

    // 先清掉浏览器语音队列，防止和 DashScope 重叠
    speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = 'zh-CN';
    utterance.rate = currentMood.rate || 0.95;
    utterance.volume = (currentMood.volume || 55) / 100;

    const voices = speechSynthesis.getVoices();
    const zhVoice = voices.find(v => v.lang.startsWith('zh'));
    if (zhVoice && utterance.lang === 'zh-CN') utterance.voice = zhVoice;

    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    utterance.onend = finish;
    utterance.onerror = finish;
    setTimeout(() => finish(), 30000);
    speechSynthesis.speak(utterance);
  });
}

function playDashScopeTTS(text) {
  return new Promise((resolve, reject) => {
    const cleanText = text.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '');
    if (!cleanText.trim() || cleanText.length < 2) { resolve(); return; }
    const timeout = setTimeout(() => { reject(new Error('timeout 30s')); }, 30000);

    fetch('/api/dashscope-tts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: cleanText, rate: currentMood.rate, volume: currentMood.volume }),
    })
    .then(res => {
      console.log('TTS HTTP:', res.status, res.headers.get('content-type'));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.blob();
    })
    .then(blob => {
      console.log('TTS blob:', blob.size, 'bytes, type:', blob.type);
      if (!blob || blob.size < 100) {
        clearTimeout(timeout);
        resolve();
        return;
      }
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      currentAudio = audio;
      let done = false;
      const cleanup = () => {
        clearTimeout(timeout);
        URL.revokeObjectURL(url);
        if (currentAudio === audio) currentAudio = null;
      };
      audio.onended = () => {
        if (done) return;
        done = true;
        cleanup();
        resolve();
      };
      audio.onerror = (e) => {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error('audio play error'));
      };
      audio.play().catch(e => {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error('play() rejected: ' + e.message));
      });
    })
    .catch(err => { clearTimeout(timeout); reject(err); });
  });
}

function waitForTTSComplete() {
  return new Promise((resolve) => {
    const check = () => {
      if (!ttsPlaying && ttsQueue.length === 0) {
        resolve();
      } else { setTimeout(check, 300); }
    };
    check();
  });
}

hangupBtn.addEventListener('click', () => {
  console.log('🖱️ hangupBtn 被点击, callState:', callState);
  if (callState === 'IDLE') startCall(); else hangup();
});
console.log('✅ call-state.js 初始化完成, hangupBtn:', hangupBtn);
