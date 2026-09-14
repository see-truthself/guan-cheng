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

// ===== 录音中的 VAD（你说完话检测）=====
// 以前：录音期间不做任何检测，傻录满 30s 才上传 → 你说完话还要干等几十秒沉默。
// 现在：监听麦克风音量，说过话之后安静超过 END_SILENCE_MS 就自动收音上传。
let vadAudioCtx = null;
let vadAnalyser = null;
let vadRaf = null;
let vadHasSpoken = false;     // 本段录音里到底听没听到你说话
let vadLastSoundAt = 0;
const VAD_SPEECH_RMS = 0.045; // 判定"在说话"的音量阈值
const VAD_END_SILENCE_MS = 1100; // 说完之后安静这么久 = 你说完了
const VAD_MIN_MS = 700;       // 至少录这么久才允许 VAD 收音（防掐掉第一个字）

// ===== 录音中的 VAD（你说完话检测）实现 =====
function stopVAD() {
  if (vadRaf) { cancelAnimationFrame(vadRaf); vadRaf = null; }
  if (vadAudioCtx) { try { vadAudioCtx.close(); } catch (e) {} vadAudioCtx = null; }
  vadAnalyser = null;
}

function startVAD(stream) {
  stopVAD();
  vadHasSpoken = false;
  vadLastSoundAt = Date.now();
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  try {
    vadAudioCtx = new Ctx();
    const src = vadAudioCtx.createMediaStreamSource(stream);
    vadAnalyser = vadAudioCtx.createAnalyser();
    vadAnalyser.fftSize = 512;
    src.connect(vadAnalyser);
    const data = new Uint8Array(vadAnalyser.fftSize);
    const startedAt = Date.now();
    const check = () => {
      if (!vadAnalyser || !isRecording) { stopVAD(); return; }
      vadAnalyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
      const rms = Math.sqrt(sum / data.length);
      const now = Date.now();
      if (rms > VAD_SPEECH_RMS) { vadHasSpoken = true; vadLastSoundAt = now; }
      // 听到你说过话、且安静够久 → 判定你说完了，提前收音（替代傻录满 30s）
      if (vadHasSpoken && now - startedAt > VAD_MIN_MS && now - vadLastSoundAt > VAD_END_SILENCE_MS) {
        stopVAD();
        if (mediaRecorder && mediaRecorder.state === 'recording') {
          console.log('🎤 VAD：检测到你已说完，提前收音上传');
          mediaRecorder.stop();
        }
        return;
      }
      vadRaf = requestAnimationFrame(check);
    };
    vadRaf = requestAnimationFrame(check);
  } catch (e) { /* VAD 失败不影响原录音流程，退回 30s 上限 */ }
}

// ===== 沉默检测（动态阈值：心时喂参） =====
let silenceTimer = null;
let cachedHeartType = 'calm';
let cachedHeartScore = 50;
let cachedTimePeriod = '下午';

// 防自嗨：连续主动搭话计数。用户每次开口（ASR 成功）清零；
// 连续 N 次「观澄主动搭话 → 用户还是沉默」后，观澄安静下来不再硬撑话题。
let proactiveStreak = 0;
const PROACTIVE_STREAK_MAX = 2; // 最多连续主动搭话 2 次，之后闭嘴等用户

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

  // 观澄在说 → 只有 TTS 真的还在播时才拒绝；音频早停了却卡在 SPEAKING 状态，才强制恢复。
  // （旧逻辑无条件 dispatch TTS_FINISHED，定时器跑早一点就会把它自己拦腰掐断）
  if (callState === 'SPEAKING') {
    const ttsActive = (typeof ttsQueue !== 'undefined' && ttsQueue.isPlaying) || !!currentAudio;
    if (ttsActive) {
      console.log('👂 TTS 仍在播放，忽略提前的回听请求（防自我打断）');
      return;
    }
    dispatch(E.TTS_FINISHED);
  } else if (callState === 'PROCESSING') {
    // 思考中被要求回听 = 打断思考（状态机 PROCESSING:BARGE_IN → LISTENING）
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
  stopVAD();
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

  // 防自嗨：已经连续主动搭话 proactiveStreak 次还没等到用户开口 → 安静下来
  if (action === 'speak' && proactiveStreak >= PROACTIVE_STREAK_MAX) {
    console.log(`[rhythm] 防自嗨：已连续主动搭话 ${proactiveStreak} 次，安静等用户`);
    startListening(); // 继续听，但不再主动搭话
    return;
  }

  if (action === 'speak') {
    proactiveStreak++;
    sendProactiveMessage();
  } else if (action === 'ask_llm') {
    await askRhythmLlm(lastUserMsg?.content || '');
  } else if (action === 'listen') {
    // 继续听 = 重新录音（录音超时→ASR空 的自然循环就是沉默检测，无需独立 silenceTimer）
    startListening();
  } else {
    console.log('[rhythm] 保持沉默');
    startListening(); // stay_silent 也是回听等用户，只是不搭话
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
      startListening(); // 继续听 = 重新录音
    } else if (action === 'silent') {
      // 有意沉默：回听等用户（重新录音），不再主动搭话
      console.log('[rhythm] LLM 判定沉默，回听等待');
      startListening();
    }
  } catch (err) {
    console.error('[rhythm] LLM 兜底失败:', err.message);
    startListening(); // 失败保守回听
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
      body: JSON.stringify({ messages: prompt, mode: 'call', skipL3: true, focusLock: getCurrentFocusLock() || undefined })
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
      stopVAD();
      if (callState !== 'LISTENING') return; // 双重触发防御：已在 PROCESSING 就忽略
      const blob = new Blob(audioChunks, { type: 'audio/webm' });
      audioChunks = [];
      isRecording = false;
      dispatch(E.RECORDING_FINISHED);

      try {
        const text = await sendToASR(blob);
        if (text && text.trim()) {
          proactiveStreak = 0; // 用户开口了，重置防自嗨计数
          addSubtitle('user', text.trim());
          await sendVoiceMessage(text.trim());
        } else {
          // 录音超时 + 没听到 = 用户沉默了一整段录音。
          // 此时才做「该不该主动搭话」的决策（而非录音期间 15s 就打断）。
          callSubtitle.innerHTML = '';
          dispatch(E.ASR_EMPTY);
          await decideWhetherToSpeak();
        }
      } catch (err) {
        console.error('🎤 ASR 失败:', err);
        callSubtitle.innerHTML = '<div class="subtitle-line assistant" style="color:rgba(180,60,40,0.5)">没听清，再说一次</div>';
        dispatch(E.ASR_FAILED);
        startListening(); // ASR 失败：回听，重新录音（不主动搭话）
      }

      stream.getTracks().forEach(t => t.stop());
      recordingStream = null;
    };

    mediaRecorder.start(100);
    isRecording = true;
    startVAD(stream); // 边录边听"你说完没有"——说完即收音，不再傻录满 30s
    // silenceTimer 改到「录音超时 + ASR 空」之后由 decideWhetherToSpeak 决定是否搭话/继续等。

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

  const res = await fetch('/api/voice/asr', {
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
