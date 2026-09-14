/**
 * call/greet.js — 主动搭话 + 问候
 *
 * 空闲时主动开口，重逢时问候，摄像头检测到人时问候。
 * 依赖 state.js 的共享变量，sense.js 的 computeReunionGap。
 */

// ===== 主动消息池 =====
function getProactiveMessage(context) {
  const { period, specialDay, reunionMinutes } = context;

  if (specialDay) {
    const pool = [`今天${specialDay}，`, `${specialDay}快乐。`];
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

  const lastProactive = parseInt(localStorage.getItem('guancheng-last-proactive') || '0', 10);
  if (Date.now() - lastProactive < 15 * 1000) return false;

  return true;
}

function markProactiveSpoken() {
  localStorage.setItem('guancheng-last-proactive', String(Date.now()));
}

async function doProactiveGreeting() {
  if (callState !== 'IDLE') return;
  if (greetingInProgress) return;
  if (Date.now() - greetingCooldown < GREETING_COOLDOWN) return;

  greetingCooldown = Date.now(); // 占坑，防止并发触发
  let timeCtx = { period: '', hour: new Date().getHours(), isWeekend: false, specialDay: null, dateKey: '' };
  try { const r = await fetch('/api/time'); if (r.ok) timeCtx = await r.json(); } catch (e) {}
  const reunionMinutes = computeReunionGap();

  // 重逢问候（只触发一次）
  if (reunionMinutes > 30 && !reunionGreetingShown) {
    reunionGreetingShown = true;
    greetingInProgress = true;
    const msg = getProactiveMessage({ ...timeCtx, reunionMinutes });

    messages.push({ role: 'assistant', content: msg, _callMode: currentMode === 'call' });
    saveMessages();

    if (currentMode === 'call') {
      const div = document.createElement('div');
      div.className = 'subtitle-line assistant';
      div.textContent = msg;
      callSubtitle.appendChild(div);
      const cleanedMsg = stripMarkdownForSpeech(msg);
      if (cleanedMsg.length >= 2) ttsQueue.push(cleanedMsg);
      dispatch(EV.TTS_QUEUED);
      playNextTTS();
      waitForTTSComplete().then((fresh) => {
        if (!fresh) { greetingInProgress = false; return; }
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

    messages.push({ role: 'assistant', content: msg, _callMode: currentMode === 'call' });
    saveMessages();

    if (currentMode === 'call') {
      const div = document.createElement('div');
      div.className = 'subtitle-line assistant';
      div.textContent = msg;
      callSubtitle.appendChild(div);
      const cleanedMsg2 = stripMarkdownForSpeech(msg);
      if (cleanedMsg2.length >= 2) ttsQueue.push(cleanedMsg2);
      dispatch(EV.TTS_QUEUED);
      playNextTTS();
      waitForTTSComplete().then((fresh) => {
        if (!fresh) { greetingInProgress = false; return; }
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
      body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], mode: 'call', skipL3: true, focusLock: getCurrentFocusLock() || undefined })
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

console.log('👋 call/greet.js 已加载');
