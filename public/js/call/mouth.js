/**
 * call/mouth.js — 嘴：LLM 发送 + TTS 队列 + 字幕 + stripMarkdown
 *
 * 发送语音消息给 AI，管理 TTS 播放队列，
 * 处理流式字幕、文本清洗、语言检测。
 * stripMarkdownForSpeech 挂到 window 供 chat.js 共用。
 */

// ===== 字幕 =====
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

// ===== 发送语音消息给 AI =====
async function sendVoiceMessage(text) {
  messages.push({ role: 'user', content: text, _callMode: true });
  saveMessages();
  isGenerating = true;
  bumpGeneration();
  try {
    setProcessing();
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, mode: 'call', mood: currentMood, useAgent: true, focusLock: getCurrentFocusLock() || undefined })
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
              const last = ttsQueue.peekLast();
              if (cleaned.length >= 6 && (!last || !isSimilar(last, cleaned))) {
                ttsQueue.push(cleaned);
              }
            });
            spokenLen += sentences.join('').length;
            ensureTTSRunning();
          }
        } else if (data.type === 'pause') {
          // 节奏停顿：显示思考态字幕
          callSubtitle.innerHTML = '';
          const div = document.createElement('div');
          div.className = 'subtitle-line assistant rhythm-pause';
          div.textContent = '观澄：···';
          callSubtitle.appendChild(div);
        } else if (data.type === 'silence') {
          // 选择沉默：ink 轻脉动，回到听
          callSubtitle.innerHTML = '';
          const div = document.createElement('div');
          div.className = 'subtitle-line assistant rhythm-silence';
          div.textContent = '观澄：（安静）';
          callSubtitle.appendChild(div);
          isGenerating = false;
          // 短暂显示后回到听
          setTimeout(() => {
            if (currentMode === 'call' && callState !== 'IDLE') startListening();
          }, 1500);
          return; // 不走后续 TTS 逻辑
        } else if (data.type === 'tool') {
          const doing = data.phase === 'done'
            ? (data.name === 'browser' ? '望过窗外' : data.name === 'knowledge' ? '翻过笔记' : '动过了')
            : (data.name === 'browser' ? '望向窗外...' : data.name === 'knowledge' ? '翻着笔记...' : '动手...');
          if (callStatus) callStatus.textContent = doing;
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
      messages.push({ role: 'assistant', content: fullText, _callMode: true });
      saveMessages();
    }

    waitForTTSComplete().then((fresh) => {
      if (!fresh) return;
      if (fullText) postRoundProcess(text, fullText);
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

// ===== 句子切分 =====
function extractSentences(text) {
  const sentences = [];
  let buf = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    buf += ch;
    const isCjkEnd = '。！？；…\n'.includes(ch);
    const isEnPeriod = ch === '.' && (i + 1 >= text.length || /[\s\n]/.test(text[i + 1]));
    if (isCjkEnd || isEnPeriod) {
      const s = buf.trim();
      const contentChars = s.replace(/[。！？；…、，,.:;!?'"\-—()（）\[\]【】\s\n\r#*>=+<>/\\|~`]/g, '');
      if (s && contentChars.length >= 6) {
        sentences.push(s);
      } else if (contentChars.length > 0) {
        buf = s;
        continue;
      }
      buf = '';
    }
  }
  const s = buf.trim();
  const cc = s.replace(/[。！？；…、，,.:;!?'"\-—()（）\[\]【】\s\n\r#*>=+<>/\\|~`]/g, '');
  if (s && cc.length >= 6) sentences.push(s);
  return sentences;
}

// ===== 文本工具 =====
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
    const code = text.charCodeAt(i);
    if ((code >= 0x4E00 && code <= 0x9FFF) || (code >= 0x3400 && code <= 0x4DBF)) cjk++;
    else if ((code >= 0x41 && code <= 0x7A) || (code >= 0x61 && code <= 0x7A)) ascii++;
  }
  if (cjk === 0 && ascii === 0) return 'zh';
  return ascii > cjk * 2 ? 'en' : 'zh';
}

/** 去掉语音朗读时的 Markdown 标记（chat.js 引用 window.stripMarkdownForSpeech；后端 lib/speech.js 有对应副本，改动需同步） */
function stripMarkdownForSpeech(text) {
  return String(text || '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/（[^）]*）/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\|/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/\*([^*]*)\*/g, '$1')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/^\d+[.、]\s*/gm, '')
    .replace(/^>\s*/gm, '')
    .replace(/[\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
// 挂到 window 供 chat.js 共用（去重）
window.stripMarkdownForSpeech = stripMarkdownForSpeech;

/** 长文本切片：TTS 单次合成上限 */
function splitLongText(text, max = 150) {
  const s = String(text || '').trim();
  if (s.length <= max) return [s];
  const parts = [];
  for (let i = 0; i < s.length; i += max) parts.push(s.slice(i, i + max));
  return parts;
}

// ===== 相似度（防模型自我重复）=====
function isSimilar(a, b) {
  const s = (x) => x.replace(/\s/g, '');
  const A = s(a), B = s(b);
  if (A.length < 4 || B.length < 4) return false;
  if (A.includes(B) || B.includes(A)) return true;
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

// ===== TTS 队列 =====
function playNextTTS() {
  if (ttsQueue.isPlaying) return;
  if (ttsQueue.isEmpty) return;
  const text = ttsQueue.start();
  console.log('🔊 TTS 播放:', text.slice(0, 40));

  playDashScopeTTS(text).catch(e => {
    console.warn('⚠️ DashScope TTS 失败:', e.message);
  }).finally(() => {
    ttsQueue.finish();
    if (!ttsQueue.isEmpty) {
      setTimeout(() => playNextTTS(), 150);
    }
  });
}

function ensureTTSRunning() {
  if (ttsQueue.shouldContinue) playNextTTS();
}

function playDashScopeTTS(text) {
  return new Promise((resolve, reject) => {
    const cleanText = stripMarkdownForSpeech(text);
    if (!cleanText.trim() || cleanText.length < 2) { resolve(); return; }

    const chunks = splitLongText(cleanText, 150);
    if (chunks.length > 1) {
      for (let i = 1; i < chunks.length; i++) ttsQueue.push(chunks[i]);
    }
    const sendText = chunks[0];

    let done = false;
    let timeout = null;
    let stopAudio = () => {};
    const controller = new AbortController();

    abortCurrentTTS = () => {
      if (done) return;
      done = true;
      controller.abort();
      stopAudio();
      reject(new Error('aborted'));
    };

    timeout = setTimeout(() => {
      if (!done) {
        done = true;
        stopAudio();
        reject(new Error('timeout 30s'));
      }
    }, 30000);

    fetch('/api/voice/dashscope-tts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: sendText, rate: currentMood.rate, volume: currentMood.volume }),
      signal: controller.signal,
    })
    .then(res => {
      console.log('TTS HTTP:', res.status, res.headers.get('content-type'));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.blob();
    })
    .then(blob => {
      if (done) return;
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
    .catch(err => {
      clearTimeout(timeout);
      if (err?.name === 'AbortError') { return; }
      reject(err);
    });
  });
}

function waitForTTSComplete() {
  const gen = callGeneration;
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      console.warn('⚠️ TTS 等待超时，优雅降级');
      ttsQueue.finish();
      resolve(gen === callGeneration);
    }, 30000);

    const check = () => {
      if (gen !== callGeneration) {
        clearTimeout(timeout);
        resolve(false);
        return;
      }
      if (ttsQueue.isDone) {
        clearTimeout(timeout);
        resolve(true);
      } else {
        setTimeout(check, 300);
      }
    };
    check();
  });
}

// ===== 启动（全部模块加载完毕后执行）=====
startIdleProactiveLoop();
console.log('✅ call/ 系统初始化完成, hangupBtn:', hangupBtn);
