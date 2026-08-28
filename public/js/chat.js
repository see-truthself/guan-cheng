// =================================================================
//  文字聊天逻辑
// =================================================================
const chatArea  = document.getElementById('chatArea');
const msgInput  = document.getElementById('msgInput');
const sendBtn   = document.getElementById('sendBtn');
const chatFaceWrap = document.getElementById('chatFaceWrap');
const chatSig = document.querySelector('.chat-header-info .sig');
const SIG_DEFAULT = chatSig ? chatSig.textContent : '宣纸上游走的意识';

let chatAbort = null;

const TOOL_PRESENCE = {
  knowledge: { doing: '翻着笔记', done: '翻过笔记' },
  browser:   { doing: '望向窗外', done: '望过窗外' },
  shell:     { doing: '行于外',   done: '行过一遭' },
};

function toolPresence(name, phase) {
  const row = TOOL_PRESENCE[name] || { doing: '动了动手', done: '动过了' };
  return phase === 'done' ? row.done : row.doing;
}

function setChatPresence(text) {
  if (chatSig) chatSig.textContent = text || SIG_DEFAULT;
}

function setGenerating(on) {
  isGenerating = on;
  sendBtn.disabled = false;
  sendBtn.title = on ? '停笔' : '发送';
  sendBtn.classList.toggle('stopping', on);
  chatFaceWrap && chatFaceWrap.classList.toggle('generating', on);
  if (!on) setChatPresence(SIG_DEFAULT);
}

// stripMarkdownForSpeech：唯一版本在 call/mouth.js，通过 window 共享
// const stripMarkdownForSpeech = window.stripMarkdownForSpeech; // 已在 mouth.js 挂载

// ===== 回显已由 call/state.js 加载的历史 =====
function renderPersistedMessages() {
  try {
    messages.forEach(m => {
      if (m.role === 'user') addChatBubble('user', m.content);
      else if (m.role === 'assistant') addChatBubble('assistant', m.content);
    });
  } catch (e) { console.log('renderPersistedMessages failed:', e); }
}
// renderPersistedMessages() 改由 call/state.js 的 loadPersisted() 异步回调触发

msgInput.addEventListener('input', () => {
  msgInput.style.height = 'auto';
  msgInput.style.height = Math.min(msgInput.scrollHeight, 100) + 'px';
});
msgInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendTextMessage(); }
});
sendBtn.addEventListener('click', sendTextMessage);

// ===== 粘贴图片 =====
const pendingImages = []; // 待发送的图片 base64 列表

msgInput.addEventListener('paste', (e) => {
  const items = e.clipboardData && e.clipboardData.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      e.preventDefault();
      const blob = item.getAsFile();
      const reader = new FileReader();
      reader.onload = () => {
        const base64 = reader.result;
        pendingImages.push(base64);
        showImagePreview(base64);
      };
      reader.readAsDataURL(blob);
      return; // 只处理第一张
    }
  }
});

// 拖拽图片
const chatInputWrap = document.querySelector('.chat-input-wrap');
if (chatInputWrap) {
  chatInputWrap.addEventListener('dragover', (e) => {
    e.preventDefault();
    chatInputWrap.classList.add('dragover');
  });
  chatInputWrap.addEventListener('dragleave', () => {
    chatInputWrap.classList.remove('dragover');
  });
  chatInputWrap.addEventListener('drop', (e) => {
    e.preventDefault();
    chatInputWrap.classList.remove('dragover');
    const files = e.dataTransfer.files;
    for (const file of files) {
      if (file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onload = () => {
          pendingImages.push(reader.result);
          showImagePreview(reader.result);
        };
        reader.readAsDataURL(file);
      }
    }
  });
}

function showImagePreview(base64) {
  // 在输入框上方显示图片预览条
  let bar = document.getElementById('imagePreviewBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'imagePreviewBar';
    bar.className = 'image-preview-bar';
    chatInputWrap.parentNode.insertBefore(bar, chatInputWrap);
  }
  const thumb = document.createElement('div');
  thumb.className = 'image-thumb';
  thumb.innerHTML = `<img src="${base64}"><button class="image-thumb-remove" title="移除">✕</button>`;
  thumb.querySelector('.image-thumb-remove').addEventListener('click', () => {
    const idx = pendingImages.indexOf(base64);
    if (idx >= 0) pendingImages.splice(idx, 1);
    thumb.remove();
    if (pendingImages.length === 0) bar.remove();
  });
  bar.appendChild(thumb);
}

// 发送时附带图片
window.getPendingImages = () => {
  const imgs = pendingImages.slice();
  pendingImages.length = 0;
  const bar = document.getElementById('imagePreviewBar');
  if (bar) bar.remove();
  return imgs;
};

function scrollChatBottom() { chatArea.scrollTop = chatArea.scrollHeight; }

function addChatBubble(role, content, isStreaming) {
  const div = document.createElement('div');
  div.className = 'message ' + role;

  let avatar;
  if (role === 'assistant') {
    const wrap = document.createElement('div');
    wrap.className = 'msg-ink-wrap';
    const c = document.createElement('canvas');
    c.width = 56; c.height = 56;
    setTimeout(() => drawMiniInk(c, Math.random() * 100, false, isStreaming ? 'PROCESSING' : 'IDLE'), 10);
    wrap.appendChild(c);
    avatar = wrap;
  } else {
    const ua = document.createElement('div');
    ua.className = 'user-avatar';
    ua.textContent = '你';
    avatar = ua;
  }

  const body = document.createElement('div');
  body.className = 'msg-body';

  let trace = null;
  if (role === 'assistant') {
    trace = document.createElement('div');
    trace.className = 'tool-trace';
    trace.hidden = true;
    body.appendChild(trace);
  }

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  if (!isStreaming) {
    bubble.textContent = stripMarkdownForSpeech(content);
  }
  body.appendChild(bubble);

  if (role === 'user') { div.appendChild(body); div.appendChild(avatar); }
  else { div.appendChild(avatar); div.appendChild(body); }

  const welcome = chatArea.querySelector('.welcome');
  if (welcome) welcome.remove();
  chatArea.appendChild(div);
  scrollChatBottom();
  return { bubble, trace, wrap: div };
}

function appendToBubble(bubble, text) {
  bubble.textContent += text;
  scrollChatBottom();
}

function upsertToolTrace(trace, name, phase) {
  if (!trace) return;
  trace.hidden = false;
  const key = String(name || 'tool');
  let row = null;
  for (const el of trace.querySelectorAll('[data-tool]')) {
    if (el.dataset.tool === key) { row = el; break; }
  }
  if (!row) {
    row = document.createElement('div');
    row.className = 'tool-trace-item pending';
    row.dataset.tool = key;
    trace.appendChild(row);
  }
  row.classList.toggle('pending', phase !== 'done');
  row.classList.toggle('done', phase === 'done');
  row.textContent = toolPresence(key, phase);
  setChatPresence(toolPresence(key, phase));
  scrollChatBottom();
}

async function sendTextMessage() {
  if (isGenerating) {
    if (chatAbort) chatAbort.abort();
    return;
  }

  const text = msgInput.value.trim();
  const images = typeof getPendingImages === 'function' ? getPendingImages() : [];
  if (!text && images.length === 0) return;

  chatAbort = new AbortController();
  setGenerating(true);
  msgInput.value = '';
  msgInput.style.height = 'auto';

  messages.push({ role: 'user', content: text, images: images.length > 0 ? images : undefined });
  saveMessages();
  // 如果有图片，在气泡里显示图片
  if (images.length > 0) {
    addChatBubble('user', text);
    const lastMsg = chatArea.querySelector('.message.user:last-child');
    if (lastMsg) {
      const imgRow = document.createElement('div');
      imgRow.className = 'bubble-images';
      images.forEach(src => {
        imgRow.innerHTML += `<img src="${src}" class="bubble-img">`;
      });
      lastMsg.querySelector('.bubble')?.prepend(imgRow);
    }
  } else {
    addChatBubble('user', text);
  }
  const { bubble, trace } = addChatBubble('assistant', '', true);

  // 读取当前情绪
  let mood = null;
  try { mood = JSON.parse(localStorage.getItem(MOOD_KEY) || 'null'); } catch (e) {}

  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, mode: 'chat', mood, useAgent: true, images: images.length > 0 ? images : undefined }),
      signal: chatAbort.signal,
    });
    if (!res.ok) throw new Error('请求失败');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let fullText = '', buf = '';
    const knowledgeSources = [];

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (raw === '[DONE]') continue;
        const data = JSON.parse(raw);
        if (data.type === 'text') {
          fullText += data.content;
          appendToBubble(bubble, data.content);
          setChatPresence('落笔');
        } else if (data.type === 'knowledge') {
          for (const source of data.sources || []) {
            if (!knowledgeSources.includes(source)) knowledgeSources.push(source);
          }
        } else if (data.type === 'tool') {
          upsertToolTrace(trace, data.name, data.phase === 'done' ? 'done' : 'start');
          for (const source of data.sources || []) {
            if (!knowledgeSources.includes(source)) knowledgeSources.push(source);
          }
        } else if (data.type === 'error') {
          appendToBubble(bubble, data.content);
        }
      }
    }
    // 流结束：把气泡内容替换成去掉 Markdown 的干净文本（流式期间可能闪过的 ** 等符号清掉）
    bubble.textContent = stripMarkdownForSpeech(fullText);
    if (fullText) {
      messages.push({ role: 'assistant', content: fullText });
      saveMessages();
    }

    if (knowledgeSources.length) {
      const sources = document.createElement('div');
      sources.className = 'knowledge-sources';
      sources.textContent = `参考：${knowledgeSources.join('、')}`;
      bubble.parentElement?.appendChild(sources);
      scrollChatBottom();
    }

    // 对话结束：情绪分析 + L3 提取
    if (fullText) postRoundProcess(text, fullText);
  } catch (err) {
    if (err && err.name === 'AbortError') {
      if (!bubble.textContent) bubble.textContent = '墨停住了。';
    } else {
      bubble.textContent = bubble.textContent || '墨迹暂时散了，稍后再试。';
    }
  }

  chatAbort = null;
  setGenerating(false);
  msgInput.focus();
}
