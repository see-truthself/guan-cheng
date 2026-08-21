// =================================================================
//  文字聊天逻辑
// =================================================================
const chatArea  = document.getElementById('chatArea');
const msgInput  = document.getElementById('msgInput');
const sendBtn   = document.getElementById('sendBtn');
const chatInkMiniWrap = document.getElementById('chatInkMiniWrap');

// 去掉 Markdown 标记（与 call-state.js / lib/speech.js 同逻辑的内联副本），
// 文字聊天不渲染 Markdown，观澄说话是干净的纯文本。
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

// ===== 回显已由 call-state.js 加载的历史 =====
function renderPersistedMessages() {
  try {
    messages.forEach(m => {
      if (m.role === 'user') addChatBubble('user', m.content);
      else if (m.role === 'assistant') addChatBubble('assistant', m.content);
    });
  } catch (e) { console.log('renderPersistedMessages failed:', e); }
}
// renderPersistedMessages() 改由 call-state.js 的 loadPersisted() 异步回调触发

msgInput.addEventListener('input', () => {
  msgInput.style.height = 'auto';
  msgInput.style.height = Math.min(msgInput.scrollHeight, 100) + 'px';
});
msgInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendTextMessage(); }
});
sendBtn.addEventListener('click', sendTextMessage);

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
    setTimeout(() => drawMiniInk(c, Math.random() * 100, false, 'IDLE'), 10);
    wrap.appendChild(c);
    avatar = wrap;
  } else {
    const ua = document.createElement('div');
    ua.className = 'user-avatar';
    ua.textContent = '你';
    avatar = ua;
  }

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  if (isStreaming) {
    // 不再显示打字指示器，直接等文字流进来
  } else {
    bubble.textContent = stripMarkdownForSpeech(content);
  }

  if (role === 'user') { div.appendChild(bubble); div.appendChild(avatar); }
  else { div.appendChild(avatar); div.appendChild(bubble); }

  const welcome = chatArea.querySelector('.welcome');
  if (welcome) welcome.remove();
  chatArea.appendChild(div);
  scrollChatBottom();
  return bubble;
}

function appendToBubble(bubble, text) {
  bubble.textContent += text;
  scrollChatBottom();
}

async function sendTextMessage() {
  const text = msgInput.value.trim();
  if (!text || isGenerating) return;
  isGenerating = true;
  sendBtn.disabled = true;
  msgInput.value = '';
  msgInput.style.height = 'auto';

  chatInkMiniWrap.classList.add('generating');

  messages.push({ role: 'user', content: text });
  saveMessages();
  addChatBubble('user', text);
  const bubble = addChatBubble('assistant', '', true);

  // 读取当前情绪
  let mood = null;
  try { mood = JSON.parse(localStorage.getItem(MOOD_KEY) || 'null'); } catch (e) {}

  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, mode: 'chat', mood, useAgent: true })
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
        } else if (data.type === 'knowledge') {
          for (const source of data.sources || []) {
            if (!knowledgeSources.includes(source)) knowledgeSources.push(source);
          }
        } else if (data.type === 'tool') {
          // 工具调用仅作为流程状态；回答正文仍由 text 事件呈现。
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
    bubble.textContent = '墨迹暂时散了，稍后再试。';
  }

  isGenerating = false;
  sendBtn.disabled = false;
  chatInkMiniWrap.classList.remove('generating');
  msgInput.focus();
}
