/**
 * call/ear.js — 耳：录音 + ASR + 打断 + 沉默检测 + 节奏判断
 *
 * 负责听到用户说话（MediaRecorder + StepFun ASR），
 * 打断机制（barge-in），沉默超时后的主动搭话决策。
 */

// ===== 打断（barge-in）— 观澄说话时监听用户开口 =====
let bargeStream = null;
let bargeAudioCtx = null;
let bargeAnalyser = null;
let bargeRaf = null;
let bargeArmedAt = 0;
const BARGE_ENABLED = false;       // 打断总开关：回声消除不可靠，默认关闭
const BARGE_THRESHOLD = 0.08;      // 用户开口的 RMS 阈值
const BARGE_SETTLE_MS = 300;       // 说话开始后 N 毫秒内不触发
const BARGE_CONSECUTIVE = 4;       // 连续 N 帧超阈值才算开口

// ===== 录音诊断 =====
let recLog = [];

// ===== 沉默检测（动态阈值：心时喂参） =====
let silenceTimer = null;
let cachedHeartType = 'calm';
let cachedHeartScore = 50;
let cachedTimePeriod = '下午';

/** 从后端拉取心时状态（低频，5s 轮询由 sidebar 已有 /api/heart） */
async function refreshRhythmState() {
  try {
    const [heartRes, timeRes] = await Promise.all([
      fetch('/api/heart').then(r => r.json()).catch(() => null),
      fetch('/api/time').then(r => r.json()).catch(() => null),
    ]);
    if (heartRes?.state) {
      cachedHeartType = heartRes.state.type || 'calm';
      cachedHeartScore = heartRes.state.score || 50;
    }
    if (timeRes?.period) {
      cachedTimePeriod = timeRes.period;
    }
  } catch (e) {}
}

/** 动态沉默阈值（秒）：心重→给空间，深夜→放慢，重逢→快接 */
function getSilenceSeconds() {
  let s = 15; // 基准 15s

  // 心状态修正
  if (cachedHeartType === 'heavy' || cachedHeartType === 'crisis') {
    s += 8; // 心重 → 给足空间
  } else if (cachedHeartType === 'anxious') {
    s += 4;
  } else if (cachedHeartType === 'fierce') {
    s -= 4; // 激昂 → 快接
  }

  // 时间修正
  if (cachedTimePeriod === '深夜') {
    s += 8; // 深夜放慢
  } else if (cachedTimePeriod === '凌晨') {
    s += 4;
  }

  // 随机抖动 ±2s
  s += Math.round(Math.random() * 4 - 2);

  return Math.max(6, Math.min(35, s)); // 钳位 6-35s
}

// ===== 录音 =====
function startListening() {
  console.log('🔊 startListening 调用 callState:', callState, 'isRecording:', isRecording);

  if (callState === 'SPEAKING' || callState === 'PROCESSING') {
    stopSpeaking();
    dispatch(E.BARGE_IN);
  }
  if (callState !== 'IDLE' && callState !== 'LISTENING') return;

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
  if (abortCurrentTTS) { try { abortCurrentTTS(); } catch (e) {} abortCurrentTTS = null; }
  if (currentAudio) { currentAudio.pause(); currentAudio = null; }
  ttsQueue.clear();
  stopSilenceTimer();
}

function setProcessing() { stopRecording(); dispatch(E.RECORDING_FINISHED); }
function setSpeaking()   { dispatch(E.LLM_FIRST_TOKEN); }

// ===== 打断机制 =====
function armBargeIn() {
  disarmBargeIn();
  if (!BARGE_ENABLED) return;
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
    let bargeHits = 0;
    const check = () => {
      if (callState !== 'SPEAKING' || !bargeAnalyser) { disarmBargeIn(); return; }
      if (Date.now() - bargeArmedAt < BARGE_SETTLE_MS) { bargeRaf = requestAnimationFrame(check); return; }
      bargeAnalyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
      const rms = Math.sqrt(sum / data.length);
      if (rms > BARGE_THRESHOLD) {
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
  stopSpeaking();
  dispatch(E.BARGE_IN);
  startVoiceRecording(stream);
}

// ===== 沉默检测 + 节奏判断 =====
function startSilenceTimer() {
  stopSilenceTimer();
  const silenceMs = getSilenceSeconds() * 1000;
  silenceTimer = setTimeout(() => {
    if (callState !== 'LISTENING') return;
    decideWhetherToSpeak();
  }, silenceMs);
}

function stopSilenceTimer() {
  if (silenceTimer) { clearTimeout(silenceTimer); silenceTimer = null; }
}

async function decideWhetherToSpeak() {
  if (callState !== 'LISTENING') return;

  const lastMsg = messages.length ? messages[messages.length - 1] : null;
  const lastUserMsg = [...messages].reverse().find(m => m.role === 'user');
  let consecutiveUser = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') consecutiveUser++;
    else break;
  }

  const R = (typeof GuanchengRhythm !== 'undefined') ? GuanchengRhythm : null;

  let action;
  if (R) {
    const d = R.decideRhythm({
      lastUserText: lastUserMsg?.content || '',
      lastRole: lastMsg?.role || null,
      silenceMs: getSilenceSeconds() * 1000,
      hour: new Date().getHours(),
      consecutiveUserCount: consecutiveUser,
    });
    action = d.action;
    console.log(`[rhythm] 决策: ${d.action} (${d.reason})`);
  } else {
    action = 'speak';
  }

  if (action === 'speak') {
    sendProactiveMessage();
  } else if (action === 'ask_llm') {
    await askRhythmLlm(lastUserMsg?.content || '');
  } else if (action === 'listen') {
    startSilenceTimer();
  } else {
    console.log('[rhythm] 保持沉默');
  }
}

async function askRhythmLlm(lastUserText) {
  if (callState !== 'LISTENING') return;
  try {
    const res = await fetch('/api/rhythm', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recent: messages.slice(-8), lastUserText }),
    });
    if (!res.ok) throw new Error('rhythm HTTP ' + res.status);
    const { action } = await res.json();
    console.log(`[rhythm] LLM 判定: ${action}`);

    if (callState !== 'LISTENING') return;
    if (action === 'speak') {
      sendProactiveMessage();
    } else if (action === 'listen') {
      startSilenceTimer();
    } else if (action === 'silent') {
      // 有意沉默：明确结束本轮，等用户下次开口再重启计时
      // （否则沉默检测链路悄悄断掉——既不动作也不计时）
      stopSilenceTimer();
      console.log('[rhythm] LLM 判定沉默，结束本轮等待');
    }
  } catch (err) {
    console.error('[rhythm] LLM 兜底失败:', err.message);
    startSilenceTimer();
  }
}

async function sendProactiveMessage() {
  stopRecording();
  dispatch(E.SILENCE_TIMEOUT);
  bumpGeneration();

  const recentText = messages.map(m => m.content).join(' ').slice(-200);
  const lang = recentText.trim() ? detectLang(recentText) : 'zh';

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
      waitForTTSComplete().then((fresh) => { if (fresh) delayedStartListening(); });
    } else {
      delayedStartListening(300);
    }
  } catch (err) {
    console.error('Proactive error:', err);
    delayedStartListening(500);
  }
}

// ===== 语音录制 =====
async function startVoiceRecording(existingStream) {
  if (isRecording) return;

  try {
    let stream = existingStream || null;
    if (!stream) {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { sampleRate: 16000, channelCount: 1, echoCancellation: true }
      });
    }
    recordingStream = stream;

    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : 'audio/webm';
    mediaRecorder = new MediaRecorder(stream, { mimeType });
    audioChunks = [];

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) audioChunks.push(e.data);
    };

    mediaRecorder.onstop = async () => {
      if (callState === 'IDLE') return;
      const blob = new Blob(audioChunks, { type: 'audio/webm' });
      audioChunks = [];
      isRecording = false;
      dispatch(E.RECORDING_FINISHED);

      try {
        const text = await sendToASR(blob);
        if (text && text.trim()) {
          addSubtitle('user', text.trim());
          await sendVoiceMessage(text.trim());
        } else {
          callSubtitle.innerHTML = '';
          dispatch(E.ASR_EMPTY);
        }
      } catch (err) {
        console.error('🎤 ASR 失败:', err);
        callSubtitle.innerHTML = '<div class="subtitle-line assistant" style="color:rgba(180,60,40,0.5)">没听清，再说一次</div>';
        dispatch(E.ASR_FAILED);
      }

      stream.getTracks().forEach(t => t.stop());
      recordingStream = null;
    };

    mediaRecorder.start(100);
    isRecording = true;
    // 状态已在 LISTENING（由 CALL_RESUME / BARGE_IN / ASR_EMPTY / ASR_FAILED 设定），no-op
    startSilenceTimer();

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
    dispatch(E.CALL_ENDED);
  }
}

async function sendToASR(blob) {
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

  const isGarbage = !text || text.length < 2 ||
    /(.)\1{4,}/.test(text) ||
    /[^一-鿿　-〿＀-￯a-zA-Z0-9\s，。！？、；：""''…—\-\.,\?!;:‘’“”]/.test(text);
  if (isGarbage) {
    console.warn(`🎤 ASR 过滤乱码: "${text}"`);
    text = '';
  }
  return text;
}

// 通话期间每 30s 刷新节奏心时状态
setInterval(() => {
  if (currentMode === 'call' && callState !== 'IDLE') refreshRhythmState();
}, 30000);

console.log('👂 call/ear.js 已加载');
