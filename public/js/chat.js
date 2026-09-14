// =================================================================
//  文字聊天逻辑
// =================================================================
const chatArea  = document.getElementById('chatArea');
var msgInput  = document.getElementById('msgInput');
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
    // 面对面消息不属于工作台（含历史脏数据兼容）：渲染层按流过滤
    messages.filter(m => !m._callMode).forEach(m => {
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
  // 首个真实文本到达时，清掉 pause 的省略号占位，避免出现 "···正文"
  if (bubble.classList.contains('rhythm-pause')) {
    bubble.classList.remove('rhythm-pause');
    bubble.textContent = '';
  }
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

// ===== 搜索环境 / 知识库检索（工具栏触发，独立于 LLM 对话链路）=====
const SEARCH_ENGINE_LABELS = { google: 'Google', baidu: '百度', deep: 'Deep Search', exa: 'Exa', firecrawl: 'Firecrawl' };
// 实际服务的 provider（降级链命中谁就标谁，不再冒点选引擎的名）
const SERVED_BY_LABELS = { tavily: 'Tavily', firecrawl: 'Firecrawl', qianfan: '千帆', searxng: 'SearXNG', duckduckgo: 'DuckDuckGo', exa: 'Exa' };
const MSG_PLACEHOLDER_DEFAULT = '想说点什么…查天气、翻笔记也可以';
let searchModeEngine = null;

function enterSearchMode(engine) {
  searchModeEngine = SEARCH_ENGINE_LABELS[engine] ? engine : 'auto';
  msgInput.placeholder = `🔍 ${SEARCH_ENGINE_LABELS[searchModeEngine] || '搜索'}模式：输入即搜索（点 🌐 退出）`;
  msgInput.value = '';
  msgInput.focus();
  setChatPresence('望向窗外');
}

function exitSearchMode() {
  if (!searchModeEngine) return;
  searchModeEngine = null;
  msgInput.placeholder = MSG_PLACEHOLDER_DEFAULT;
  setChatPresence(SIG_DEFAULT);
}

if (typeof bus !== 'undefined' && bus.on) {
  bus.on('search:enter', ({ engine }) => enterSearchMode(engine));
  bus.on('search:exit', () => exitSearchMode());
  bus.on('tool:toggle', ({ name, enabled }) => { if (name === 'search' && !enabled) exitSearchMode(); });
}

function finishToolTurn() {
  chatAbort = null;
  setGenerating(false);
  msgInput.focus();
  scrollChatBottom();
}

async function runSearchTurn(query, bubble, trace) {
  upsertToolTrace(trace, 'browser', 'start');
  setChatPresence('望向窗外');
  try {
    const res = await fetch('/api/search', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, engine: searchModeEngine || 'auto' }),
      signal: chatAbort.signal,
    });
    const data = await res.json();
    upsertToolTrace(trace, 'browser', 'done');
    const result = (data.results || []).join('\n\n');
    const servedBy = data.servedBy ? `·${SERVED_BY_LABELS[data.servedBy] || data.servedBy}` : '';
    const header = `🔍 ${SEARCH_ENGINE_LABELS[searchModeEngine] || '搜索'}${servedBy} · ${query}`;
    bubble.textContent = result ? `${header}\n\n${stripMarkdownForSpeech(result)}` : `${header}\n\n${data.note || '没有搜到内容。'}`;
  } catch (err) {
    upsertToolTrace(trace, 'browser', 'done');
    if (err && err.name === 'AbortError') {
      if (!bubble.textContent) bubble.textContent = '搜索停住了。';
    } else {
      bubble.textContent = '搜索暂时不可用，稍后再试。';
    }
  }
  finishToolTurn();
}

async function runKnowledgeTurn(action, query, bubble, trace) {
  upsertToolTrace(trace, 'knowledge', 'start');
  setChatPresence('翻着笔记');
  try {
    const res = await fetch('/api/knowledge', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'query', query }),
      signal: chatAbort.signal,
    });
    const data = await res.json();
    upsertToolTrace(trace, 'knowledge', 'done');
    const result = (data.results || []).join('\n\n');
    const header = `📖 ${action === 'archive' ? '档案' : '笔记'} · ${query}`;
    bubble.textContent = result ? `${header}\n\n${stripMarkdownForSpeech(result)}` : `${header}\n\n${data.note || '没有找到相关笔记。'}`;
    if ((data.sources || []).length) {
      const sources = document.createElement('div');
      sources.className = 'knowledge-sources';
      sources.textContent = `参考：${data.sources.join('、')}`;
      bubble.parentElement?.appendChild(sources);
    }
  } catch (err) {
    upsertToolTrace(trace, 'knowledge', 'done');
    if (err && err.name === 'AbortError') {
      if (!bubble.textContent) bubble.textContent = '合上笔记了。';
    } else {
      bubble.textContent = '知识库暂时翻不动，稍后再试。';
    }
  }
  finishToolTurn();
}

// ===== 对话标签栏（每个对话一个独立标签）=====
let callDayView = null; // { date, msgs }
let openTabs = [];       // [{ id, type:'text'|'call', ref, label }]
let activeTabId = null;

const TAB_PREFIX = 'tab-';

function tabId(type, ref) { return TAB_PREFIX + type + '-' + ref; }
function getActiveTab() { return openTabs.find(t => t.id === activeTabId) || null; }
function inCallDayView() { return !!callDayView; }

function callDayLabelOf(date) {
  const parts = String(date).split('-').map(Number);
  return `${parts[1]}月${parts[2]}日`;
}

// ===== 标签栏渲染 =====
function renderTabs() {
  const list = document.getElementById('tabList');
  if (!list) return;
  list.innerHTML = openTabs.map(t => `
    <div class="tab-item${t.id === activeTabId ? ' active' : ''}" data-tab-id="${t.id}">
      <span class="tab-item-title">${escapeHtml(t.label)}</span>
      <button type="button" class="tab-item-close" data-tab-close="${t.id}" title="关闭">✕</button>
    </div>
  `).join('');

  list.querySelectorAll('.tab-item').forEach(el => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('.tab-item-close')) return;
      switchToTab(el.dataset.tabId);
    });
  });
  list.querySelectorAll('.tab-item-close').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(btn.dataset.tabClose);
    });
  });

  const active = list.querySelector('.tab-item.active');
  if (active) active.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ===== 标签操作 =====
function addTab(type, ref, label) {
  const id = tabId(type, ref);
  if (!openTabs.find(t => t.id === id)) {
    openTabs.push({ id, type, ref, label });
  }
  switchToTab(id);
}

function switchToTab(id) {
  const tab = openTabs.find(t => t.id === id);
  if (!tab) return;

  // 先清回看态
  if (callDayView) callDayView = null;

  activeTabId = id;
  renderTabs();

  if (tab.type === 'text') {
    // 文字标签：切换到该 session
    if (typeof switchSession === 'function') {
      const msgs = switchSession(tab.ref);
      if (msgs) {
        messages.length = 0;
        messages.push(...msgs);
      }
    }
    if (typeof rerenderChatArea === 'function') rerenderChatArea();
    if (typeof renderHistoryPanel === 'function') renderHistoryPanel();
    if (msgInput) { msgInput.placeholder = MSG_PLACEHOLDER_DEFAULT; msgInput.focus(); }
    if (chatSig) chatSig.textContent = SIG_DEFAULT;
  } else if (tab.type === 'call') {
    // 面对面标签：打开回看
    openCallDayViewInner(tab.ref);
  }
}

function closeTab(id) {
  const idx = openTabs.findIndex(t => t.id === id);
  if (idx < 0) return;
  openTabs.splice(idx, 1);

  if (id === activeTabId) {
    if (openTabs.length > 0) {
      const next = openTabs[Math.min(idx, openTabs.length - 1)];
      switchToTab(next.id);
    } else {
      activeTabId = null;
      createNewTextTab();
    }
  } else {
    renderTabs();
  }
}

function createNewTextTab() {
  if (typeof createSession === 'function') {
    const id = createSession();
    const today = new Date();
    const label = `${today.getMonth() + 1}月${today.getDate()}日`;
    addTab('text', id, label);
  }
  if (msgInput) msgInput.focus();
}

// 会话有新消息后，更新当前标签标题
function updateActiveTabLabel() {
  const tab = getActiveTab();
  if (!tab || tab.type !== 'text') return;
  const id = tab.ref;
  if (typeof listSessions === 'function') {
    const sessions = listSessions();
    const s = sessions.find(x => x.id === id);
    if (s && s.title && s.title !== '新对话') {
      tab.label = s.title;
      renderTabs();
    }
  }
}

// ===== 切换/删除会话（sidebar 调用）=====
function doSwitchSession(id) {
  if (typeof listSessions === 'function') {
    const sessions = listSessions();
    const s = sessions.find(x => x.id === id);
    // 标签标题：优先用会话标题，如果是"新对话"则用日期
    let label = s ? s.title : id.slice(0, 8);
    if (s && (s.title === '新对话' || !s.title) && s.createdAt) {
      const d = new Date(s.createdAt);
      label = `${d.getMonth() + 1}月${d.getDate()}日`;
    }
    addTab('text', id, label);
  } else {
    const msgs = switchSession(id);
    if (msgs) {
      messages.length = 0;
      messages.push(...msgs);
      if (typeof rerenderChatArea === 'function') rerenderChatArea();
    }
  }
}

async function doDeleteSession(id) {
  const result = await deleteSession(id);
  const tid = tabId('text', id);
  const idx = openTabs.findIndex(t => t.id === tid);
  if (idx >= 0) openTabs.splice(idx, 1);

  if (tid === activeTabId) {
    if (openTabs.length > 0) {
      activeTabId = openTabs[Math.min(idx, openTabs.length - 1)].id;
      switchToTab(activeTabId);
    } else {
      activeTabId = null;
      if (result) {
        messages.length = 0;
        messages.push(...result);
      }
      if (typeof rerenderChatArea === 'function') rerenderChatArea();
    }
  } else {
    if (result && getCurrentSessionId() === id) {
      messages.length = 0;
      messages.push(...result);
      if (typeof rerenderChatArea === 'function') rerenderChatArea();
    }
    renderTabs();
  }
}

// ===== 面对面回看 =====
function openCallDayView(date) {
  if (typeof addTab === 'function') {
    const label = callDayLabelOf(date) + ' 面对面';
    addTab('call', date, label);
  } else {
    openCallDayViewInner(date);
  }
}

function openCallDayViewInner(date) {
  if (typeof getCallDayMessages !== 'function') return;
  const msgs = getCallDayMessages(date);
  callDayView = { date, msgs };

  const chatAreaEl = document.getElementById('chatArea');
  if (!chatAreaEl) return;
  chatAreaEl.innerHTML = '';

  const label = callDayLabelOf(date);
  const banner = document.createElement('div');
  banner.className = 'call-day-banner';
  banner.innerHTML = `
    <div class="call-day-banner-inner">
      <span class="call-day-banner-icon">🐉</span>
      <div class="call-day-banner-texts">
        <span class="call-day-banner-title">面对面 · ${label}</span>
        <span class="call-day-banner-sub">${msgs.length} 条回看</span>
      </div>
    </div>
    <button type="button" class="call-day-back" id="callDayBack">✕ 关闭</button>`;
  chatAreaEl.appendChild(banner);

  if (msgs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'call-day-empty';
    empty.textContent = '这一天没有面对面的对话';
    chatAreaEl.appendChild(empty);
  }
  for (const m of msgs) {
    const result = addChatBubble(m.role === 'user' ? 'user' : 'assistant', m.content || '');
    if (result && result.wrap) result.wrap.classList.add('call-day-view');
  }

  if (msgInput) {
    msgInput.placeholder = `回看 ${label} 面对面记录，关闭标签后发言`;
    msgInput.blur();
  }
  if (chatSig) chatSig.textContent = `回看 · ${label} · ${msgs.length} 条`;
  chatAreaEl.scrollTop = chatAreaEl.scrollHeight;
}

function closeCallDayView() {
  if (!callDayView) return;
  callDayView = null;
  if (msgInput) msgInput.placeholder = MSG_PLACEHOLDER_DEFAULT;
  if (chatSig) chatSig.textContent = SIG_DEFAULT;
}

// 横幅关闭按钮 → 关闭标签
document.addEventListener('click', (e) => {
  if (e.target && e.target.id === 'callDayBack') {
    const tab = getActiveTab();
    if (tab && tab.type === 'call') closeTab(tab.id);
    else closeCallDayView();
  }
});

// ===== 标签初始化（标签栏 UI 已移除，openTabs 仅作内存态会话跟踪）=====
(function initTabs() {
  // 页面加载：当前 session 作为第一个标签
  if (typeof ensureSession === 'function' && typeof getCurrentSessionId === 'function') {
    const id = getCurrentSessionId();
    if (id) {
      const sessions = listSessions();
      const s = sessions.find(x => x.id === id);
      let label = s ? s.title : '新对话';
      if (s && (s.title === '新对话' || !s.title) && s.createdAt) {
        const d = new Date(s.createdAt);
        label = `${d.getMonth() + 1}月${d.getDate()}日`;
      }
      openTabs.push({ id: tabId('text', id), type: 'text', ref: id, label });
      activeTabId = tabId('text', id);
      renderTabs();
    }
  }
})();

async function sendTextMessage() {
  if (isGenerating) {
    if (chatAbort) chatAbort.abort();
    return;
  }

  // 回看模式：禁止发言
  if (inCallDayView()) {
    if (msgInput) { msgInput.value = ''; msgInput.blur(); }
    return;
  }

  // 兜底：如果当前会话不是今天的，自动切换
  if (typeof ensureSession === 'function') {
    const currentId = (typeof getCurrentSessionId === 'function') ? getCurrentSessionId() : null;
    if (currentId) {
      const list = (typeof listSessions === 'function') ? listSessions() : [];
      const s = list.find(x => x.id === currentId);
      if (!s || !isToday(s.createdAt)) {
        const newId = ensureSession();
        console.log('📅 发送时检测到跨天，切换到新会话:', newId.slice(0, 8));
      }
    }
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

  // 工具栏链路：搜索环境 / 知识库检索（不走 LLM 对话，结果不进历史）
  if (searchModeEngine) {
    await runSearchTurn(text, bubble, trace);
    return;
  }
  const knowledgeMatch = text.match(/^(翻笔记|查档案)\s*[：:]\s*([\s\S]*)$/);
  if (knowledgeMatch || window._knowledgeAction) {
    const action = knowledgeMatch
      ? (knowledgeMatch[1] === '查档案' ? 'archive' : 'notes')
      : (window._knowledgeAction === 'archive' ? 'archive' : 'notes');
    const query = (knowledgeMatch ? knowledgeMatch[2] : text).trim() || text;
    window._knowledgeAction = null;
    await runKnowledgeTurn(action, query, bubble, trace);
    return;
  }
  // 保险：进了搜索模式但引擎标记丢失 → 当作 auto 搜索
  if (/^搜索\s*[（(][^）)]*[）)]\s*[：:]|^搜索\s*[：:]/.test(text)) {
    await runSearchTurn(text.replace(/^搜索\s*([（(][^）)]*[）)])?\s*[：:]?\s*/, ''), bubble, trace);
    return;
  }

  // 读取当前情绪
  let mood = null;
  try { mood = JSON.parse(localStorage.getItem(MOOD_KEY) || 'null'); } catch (e) {}

  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: messages.filter(m => !m._callMode), mode: 'chat', mood, useAgent: true, images: images.length > 0 ? images : undefined }),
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
        } else if (data.type === 'pause') {
          // 节奏停顿：显示思考态
          bubble.classList.add('rhythm-pause');
          bubble.textContent = '···';
          setChatPresence('沉思');
        } else if (data.type === 'silence') {
          // 选择沉默：显示安静态后淡出
          bubble.classList.add('rhythm-silence');
          bubble.textContent = '·';
          setChatPresence('安静');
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
    // 流结束：沉默态特殊处理（不存 messages，淡出气泡）
    if (bubble.classList.contains('rhythm-silence')) {
      setTimeout(() => {
        bubble.style.opacity = '0';
        bubble.style.transition = 'opacity 1.5s';
        setTimeout(() => bubble.closest('.message')?.remove(), 1500);
      }, 800);
      setGenerating(false);
      msgInput.focus();
      return;
    }
    // 流结束：把气泡内容替换成去掉 Markdown 的干净文本（流式期间可能闪过的 ** 等符号清掉）
    bubble.classList.remove('rhythm-pause');
    bubble.textContent = stripMarkdownForSpeech(fullText);
    if (fullText) {
      messages.push({ role: 'assistant', content: fullText });
      saveMessages();
      // 更新当前标签标题
      updateActiveTabLabel();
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
