/**
 * call/machine.js — 状态机 + 接听/挂断
 *
 * IDLE → LISTENING → PROCESSING → SPEAKING → LISTENING
 * 状态切换驱动 UI + 打断监听。
 * startCall / hangup 挂到 window 供 app.js / ink-engine.js 调用。
 */

const STATE_CLASSES = {
  IDLE: 'state-idle', LISTENING: 'state-listening',
  PROCESSING: 'state-processing', SPEAKING: 'state-speaking'
};
const STATE_TEXT = {
  IDLE: '轻触墨迹开始', LISTENING: '正在听...',
  PROCESSING: '墨在晕染...', SPEAKING: '观澄在说...'
};

/**
 * dispatch(eventType) — 状态机驱动状态转移
 *
 * 通过 callMachine.next(event) 查转移表，合法转移自动推进，
 * 非法转移（IGNORE）打印警告但不阻断（兼容遗留强制跳转）。
 */
const E = EV;  // 引用 state.js 挂的全局事件常量

function dispatch(eventType) {
  const { state, effects } = callMachine.next({ type: eventType });
  if (effects[0] === GuanchengVoiceMachine.EFFECTS.IGNORE) {
    console.warn(`[machine] 未映射转移: ${callState} + ${eventType}，保持 ${state}`);
  } else {
    console.log(`[machine] ${eventType}: ${callState} → ${state}`);
  }
  applyCallState(state);
}

/** 内部：应用状态到 DOM + 全局变量（原 setCallState 的 UI 逻辑） */
function applyCallState(state) {
  callState = state;
  Object.values(STATE_CLASSES).forEach(c => avatarWrap.classList.remove(c));
  avatarWrap.classList.add(STATE_CLASSES[state]);
  setInkState(state);
  callStatus.textContent = STATE_TEXT[state];
  hangupBtn.title = state === 'IDLE' ? '接听' : '挂断';
  miniInkState = state;
  if (state === 'SPEAKING') armBargeIn(); else disarmBargeIn();
}

// ===== Audio unlock =====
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

// ===== 通话问候 =====
async function playGreeting(callback) {
  if (greetingInProgress) return;
  greetingInProgress = true;
  dispatch(E.CALL_STARTED);
  callSubtitle.innerHTML = '';

  // 优先用面对面历史，回退到文字对话
  let recentText = '';
  let lastTopic = '';
  if (typeof getCallHistory === 'function') {
    const callHistory = getCallHistory();
    if (callHistory.length > 0 && callHistory[0].messages.length > 0) {
      recentText = callHistory[0].messages.map(m => m.content).join(' ').slice(-200);
      const lastUser = [...callHistory[0].messages].reverse().find(m => m.role === 'user');
      if (lastUser) lastTopic = lastUser.content.slice(-80);
    }
  }
  if (!lastTopic) {
    recentText = messages.map(m => m.content).join(' ').slice(-200);
    const lastUserMsg = [...messages].reverse().find(m => m.role === 'user');
    lastTopic = lastUserMsg ? lastUserMsg.content.slice(-80) : '';
  }
  const lang = recentText.trim() ? detectLang(recentText) : 'zh';
  const hour = new Date().getHours();
  const timeHint = hour < 12 ? '上午' : hour < 18 ? '下午' : '晚上';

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

    if (callState === 'IDLE') { greetingInProgress = false; return; }
    const cleanedGreeting = stripMarkdownForSpeech(msg);
    if (cleanedGreeting.length >= 2) ttsQueue.push(cleanedGreeting);
    dispatch(E.TTS_QUEUED);
    playNextTTS();

    waitForTTSComplete().then((fresh) => {
      if (!fresh) { greetingInProgress = false; return; }
      greetingInProgress = false;
      callback();
    });
  } catch (e) {
    console.error('Greeting error:', e);
    const fallback = lang === 'en' ? 'You. Took your time.' : '嗯，你终于来了。';
    const div = document.createElement('div');
    div.className = 'subtitle-line assistant';
    div.textContent = fallback;
    callSubtitle.appendChild(div);
    if (callState === 'IDLE') { greetingInProgress = false; return; }
    const cleanedFallback = stripMarkdownForSpeech(fallback);
    if (cleanedFallback.length >= 2) ttsQueue.push(cleanedFallback);
    dispatch(E.TTS_QUEUED);
    playNextTTS();
    waitForTTSComplete().then((fresh) => {
      if (!fresh) { greetingInProgress = false; return; }
      greetingInProgress = false;
      callback();
    });
  }
}

// ===== 接听 =====
function startCall() {
  console.log('📞 startCall 触发, callState:', callState);
  if (callState !== 'IDLE') return;
  if (greetingInProgress) return;
  bumpGeneration();
  unlockAudio();
  syncMoodFromHeart(); // 从后端心跳同步情绪（收口双脑）
  if (typeof refreshRhythmState === 'function') refreshRhythmState(); // 刷新节奏心时状态
  hangupBtn.classList.add('active');
  hangupBtn.innerHTML = '&#9742;';
  hangupBtn.title = '挂断';

  // 加载面对面历史记忆（隔离于文字对话）
  if (typeof getCallTodayMessages === 'function') {
    const callMsgs = getCallTodayMessages();
    if (callMsgs.length > 0) {
      console.log(`📞 加载当日面对面记忆: ${callMsgs.length} 条`);
    }
  }
  // 面对面可检索文字对话（只读），供 agent 上下文参考
  if (typeof getRecentChatMessages === 'function') {
    window._chatContext = getRecentChatMessages(10);
  }

  if (Date.now() - greetingCooldown < GREETING_COOLDOWN) {
    console.log('📞 冷却期内，跳过问候直接倾听');
    dispatch(E.CALL_RESUME);
    startListening();
    return;
  }
  greetingCooldown = Date.now();
  playGreeting(() => { if (callState !== 'IDLE') startListening(); });
}

// ===== 挂断 =====
function hangup() {
  bumpGeneration();
  stopRecording(); stopSpeaking();
  stopSilenceTimer(); stopCameraSense();
  ttsQueue.clear(); restartAttempts = 0;
  greetingInProgress = false;
  if (currentAudio) { currentAudio.pause(); currentAudio = null; }
  dispatch(E.CALL_ENDED);
  hangupBtn.classList.remove('active');
  hangupBtn.innerHTML = '&#9743;';
  hangupBtn.title = '接听';
  callSubtitle.innerHTML = '';

  // 归档面对面消息到历史（隔离存储）
  if (typeof archiveCallToday === 'function') {
    const callMsgs = typeof getCallTodayMessages === 'function' ? getCallTodayMessages() : [];
    const callOnlyMsgs = messages.filter(m => m._callMode);
    if (callOnlyMsgs.length > 0) {
      saveCallTodayMessages([...callMsgs, ...callOnlyMsgs]);
      archiveCallToday();
    }
  }
}

// ===== 暴露到 window 供外部调用 =====
window.startCall = startCall;
window.hangup = hangup;

// ===== 按钮事件 =====
hangupBtn.addEventListener('click', () => {
  console.log('🖱️ hangupBtn 被点击, callState:', callState);
  if (callState === 'IDLE') startCall(); else hangup();
});

console.log('⚙️ call/machine.js 已加载');
