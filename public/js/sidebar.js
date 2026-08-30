/**
 * sidebar.js — 侧栏（心/能力/记忆/项目）+ 历史面板
 */

const sidebar = document.getElementById('sidebar');
const sidebarBody = document.getElementById('sidebarBody');
const sidebarToggleClose = document.getElementById('sidebarToggleClose');
const sidebarToggleOpen = document.getElementById('sidebarToggleOpen');

// ===== 侧栏板块折叠 =====
const sbCollapsed = new Set();

sidebarBody.querySelectorAll('.sb-section-header').forEach(header => {
  header.addEventListener('click', () => {
    const section = header.dataset.section;
    const content = sidebarBody.querySelector(`[data-section-content="${section}"]`);
    if (!content) return;
    if (sbCollapsed.has(section)) {
      sbCollapsed.delete(section);
      header.classList.remove('collapsed');
      content.classList.remove('collapsed');
      content.style.maxHeight = content.scrollHeight + 'px';
    } else {
      sbCollapsed.add(section);
      header.classList.add('collapsed');
      content.classList.add('collapsed');
    }
  });
});

// 初始化：只展开「心」，其余折叠
sidebarBody.querySelectorAll('.sb-section').forEach(section => {
  const header = section.querySelector('.sb-section-header');
  const content = section.querySelector('.sb-section-content');
  if (!header || !content) return;
  const sectionName = header.dataset.section;
  if (sectionName === 'heart') {
    content.style.maxHeight = content.scrollHeight + 'px';
  } else {
    sbCollapsed.add(sectionName);
    header.classList.add('collapsed');
    content.classList.add('collapsed');
  }
});
sidebarBody.querySelectorAll('.sb-section-content:not(.collapsed)').forEach(el => {
  el.style.maxHeight = el.scrollHeight + 'px';
});

// ===== 心跳脉冲 =====
const sbHeartCanvas = document.getElementById('sbHeartCanvas');
const sbHeartInfo = document.getElementById('sbHeartInfo');
let heartHistory = new Float32Array(100).fill(50);
let heartTime = 0;

function renderHeartSection() {
  // 从 /api/heart 获取情绪状态
  fetch('/api/heart').then(r => r.ok ? r.json() : null).then(data => {
    let score = 50, type = 'calm';
    if (data && data.state) {
      score = data.state.score || 50;
      type = data.state.type || 'calm';
    }
    // 推入历史
    heartHistory.copyWithin(0, 1);
    heartHistory[heartHistory.length - 1] = score;
    // 更新文字
    const moodLabels = { calm: '平静', happy: '愉悦', anxious: '不安', sad: '低落', angry: '激越', excited: '兴奋' };
    if (sbHeartInfo) sbHeartInfo.textContent = `${moodLabels[type] || type} · ${score}`;
  }).catch(() => {});

  // 画脉冲线
  drawHeartPulse();
}

function drawHeartPulse() {
  if (!sbHeartCanvas) return;
  const ctx = sbHeartCanvas.getContext('2d');
  const w = sbHeartCanvas.width, h = sbHeartCanvas.height;
  ctx.clearRect(0, 0, w, h);

  const len = heartHistory.length;
  if (len < 2) return;

  // 渐变填充（线下方区域）
  ctx.beginPath();
  for (let i = 0; i < len; i++) {
    const x = (i / (len - 1)) * w;
    const y = h - (heartHistory[i] / 100) * h * 0.7 - h * 0.1;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  // 闭合到底部形成填充区域
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(100,150,80,0.15)');
  grad.addColorStop(1, 'rgba(100,150,80,0)');
  ctx.fillStyle = grad;
  ctx.fill();

  // 脉冲线（加粗 + 深色）
  ctx.beginPath();
  for (let i = 0; i < len; i++) {
    const x = (i / (len - 1)) * w;
    const y = h - (heartHistory[i] / 100) * h * 0.7 - h * 0.1;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.strokeStyle = 'rgba(80,130,60,0.6)';
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // 末端光点（呼吸感）
  const lastY = h - (heartHistory[len - 1] / 100) * h * 0.7 - h * 0.1;
  // 外晕
  ctx.beginPath();
  ctx.arc(w, lastY, 6, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(100,150,80,0.15)';
  ctx.fill();
  // 内点
  ctx.beginPath();
  ctx.arc(w, lastY, 3, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(100,150,80,0.8)';
  ctx.fill();
}

// 5 秒刷新心跳
renderHeartSection();
setInterval(renderHeartSection, 5000);

// ===== 能力树 =====
const ABILITIES = [
  // 核心能力
  { name: '对话', desc: 'LLM + ReAct', active: true },
  { name: '语音', desc: 'ASR + TTS', active: true },
  { name: '记忆', desc: '三层档案', active: true },
  { name: '感知', desc: '摄像头', active: true },
  // 扩展插口（后续接入）
  { name: '搜索', desc: '插口', active: false, slot: true },
  { name: '知识库', desc: '插口', active: false, slot: true },
  { name: 'MCP', desc: '插口', active: false, slot: true },
];

// ===== 技能 & 工具：键与预置数据 =====
// （必须声明在 renderAbilitiesSection() 调用之前——其内部会调 loadSkillList/loadToolList）
const SKILLS_KEY = 'guancheng-skills';
const TOOLS_KEY = 'guancheng-tools';

// 预置技能（省 token 的 prompt 模板）
const DEFAULT_SKILLS = [
  { id: 'summarize', name: '总结', prompt: '请简洁总结以下内容的核心要点，不超过3条：', icon: '📝' },
  { id: 'translate', name: '翻译', prompt: '将以下内容翻译成{lang}，保持原文风格：', icon: '🌐' },
  { id: 'review',   name: '审查', prompt: '请从正确性、效率、可读性三个维度审查以下代码：', icon: '🔍' },
  { id: 'poem',     name: '写诗', prompt: '以「{topic}」为题，用文言风格写一首七绝：', icon: '✒️' },
  { id: 'explain',  name: '解说',  prompt: '用通俗比喻解释以下概念，面向非专业读者：', icon: '💡' },
];

// 预置工具（可复用的 function 模板）
const DEFAULT_TOOLS = [
  { id: 'web-search', name: '搜索', desc: 'web search', icon: '🔍', api: '/api/search' },
  { id: 'calculator', name: '计算', desc: 'math eval', icon: '🧮', api: null },
  { id: 'deep-read', name: '深读', desc: '深度阅读+摘要', icon: '📖', api: '/api/knowledge' },
];

function renderAbilitiesSection() {
  const el = sidebarBody.querySelector('[data-section-content="abilities"]');
  if (!el) return;
  const abilityHTML = ABILITIES.map(a =>
    `<div class="sb-ability-item${a.slot ? ' slot' : ''}">
      <span class="sb-ability-dot ${a.active ? 'active' : 'slot'}"></span>
      <span>${a.name}</span>
      <span class="sb-ability-desc">${a.desc}</span>
    </div>`
  ).join('');
  // 保留技能树/工具树容器，不被 innerHTML 吞掉
  el.innerHTML = abilityHTML
    + `<div class="sb-subtree"><div class="sb-subtree-header" data-subtree="skills"><span class="arrow">▹</span>技能</div><div class="sb-subtree-content" data-subtree-content="skills"></div></div>`
    + `<div class="sb-subtree"><div class="sb-subtree-header" data-subtree="tools"><span class="arrow">▹</span>工具</div><div class="sb-subtree-content" data-subtree-content="tools"></div></div>`;
  // 重新算 maxHeight
  if (!el.classList.contains('collapsed')) el.style.maxHeight = el.scrollHeight + 'px';
  // 技能/工具重新渲染（容器刚刚重建）
  renderSkillsSection();
  renderToolsSection();
  bindSubtreeToggles();
}
renderAbilitiesSection();

// ===== 记忆档案 =====
function renderMemorySection() {
  const el = sidebarBody.querySelector('[data-section-content="memory"]');
  if (!el) return;

  // 读取 L2 智慧条目数
  let l2Count = 0, l2Updated = '';
  try {
    const wisdom = JSON.parse(localStorage.getItem('guancheng-wisdom') || '[]');
    l2Count = wisdom.length;
    if (wisdom.length > 0) l2Updated = new Date(wisdom[0].updatedAt || wisdom[0].createdAt || Date.now()).toLocaleDateString('zh-CN');
  } catch (e) {}

  // L3 状态
  const l3Key = Object.keys(localStorage).filter(k => k.startsWith('guancheng-session-')).length;
  const moodText = currentMood ? `${currentMood.type} · ${currentMood.score}` : '—';

  el.innerHTML = `
    <div class="sb-memory-layer">
      <div class="sb-memory-label">L1 画像</div>
      <div class="sb-memory-detail">知己身份 · 性格 · 偏好</div>
    </div>
    <div class="sb-memory-layer">
      <div class="sb-memory-label">L2 智慧</div>
      <div class="sb-memory-detail">${l2Count} 条${l2Updated ? ' · ' + l2Updated : ''}</div>
    </div>
    <div class="sb-memory-layer">
      <div class="sb-memory-label">L3 状态</div>
      <div class="sb-memory-detail">情绪 ${moodText} · ${l3Key} 段对话</div>
    </div>
  `;
  if (!el.classList.contains('collapsed')) el.style.maxHeight = el.scrollHeight + 'px';
}
renderMemorySection();

// ===== 项目 =====
function renderProjectsSection() {
  const el = sidebarBody.querySelector('[data-section-content="projects"]');
  if (!el) return;
  // 觀澄自身就是项目，显示构建状态
  const sessionCount = Object.keys(localStorage).filter(k => k.startsWith('guancheng-session-')).length;
  const msgCount = messages ? messages.length : 0;
  el.innerHTML = `
    <div class="sb-project-item">
      <span>观澄</span>
      <span class="sb-project-status">运行中</span>
    </div>
    <div class="sb-project-detail">${sessionCount} 段对话 · 本段 ${msgCount} 条</div>
  `;
  if (!el.classList.contains('collapsed')) el.style.maxHeight = el.scrollHeight + 'px';
}
renderProjectsSection();

// ===== 技能 & 工具 =====

function loadSkillList() {
  try {
    const saved = JSON.parse(localStorage.getItem(SKILLS_KEY));
    if (Array.isArray(saved) && saved.length > 0) return saved;
  } catch (e) {}
  return DEFAULT_SKILLS;
}
function loadToolList() {
  try {
    const saved = JSON.parse(localStorage.getItem(TOOLS_KEY));
    if (Array.isArray(saved) && saved.length > 0) return saved;
  } catch (e) {}
  return DEFAULT_TOOLS;
}

function renderSkillsSection() {
  const el = sidebarBody.querySelector('[data-subtree-content="skills"]');
  if (!el) return;
  const skills = loadSkillList();
  el.innerHTML = skills.map(s =>
    `<div class="sb-skill-item" data-skill-id="${s.id}" title="${s.prompt}">
      <span class="sb-skill-icon">${s.icon}</span>
      <span>${s.name}</span>
    </div>`
  ).join('');
  // 点击技能 → 填入 prompt 前缀
  el.querySelectorAll('.sb-skill-item').forEach(item => {
    item.addEventListener('click', () => {
      const skill = skills.find(s => s.id === item.dataset.skillId);
      if (skill) {
        const msgInput = document.getElementById('msgInput');
        if (msgInput) { msgInput.value = skill.prompt.replace(/\{[^}]+\}/, '') + ' '; msgInput.focus(); }
      }
    });
  });
  if (!el.classList.contains('collapsed')) el.style.maxHeight = el.scrollHeight + 'px';
}

function renderToolsSection() {
  const el = sidebarBody.querySelector('[data-subtree-content="tools"]');
  if (!el) return;
  const tools = loadToolList();
  el.innerHTML = tools.map(t =>
    `<div class="sb-tool-item" data-tool-id="${t.id}" title="${t.desc || ''}">
      <span class="sb-skill-icon">${t.icon}</span>
      <span>${t.name}</span>
      ${t.api ? '<span class="sb-tool-api">→</span>' : ''}
    </div>`
  ).join('');
  // 点击工具 → 填入前缀
  el.querySelectorAll('.sb-tool-item').forEach(item => {
    item.addEventListener('click', () => {
      const tool = tools.find(t => t.id === item.dataset.toolId);
      if (tool) {
        const msgInput = document.getElementById('msgInput');
        if (msgInput) { msgInput.value = `用${tool.name}：`; msgInput.focus(); }
      }
    });
  });
  if (!el.classList.contains('collapsed')) el.style.maxHeight = el.scrollHeight + 'px';
}

// ===== 能力子树折叠（技能树/工具树） =====
// renderSkillsSection/renderToolsSection/bindSubtreeToggles 由 renderAbilitiesSection 统一调用
function bindSubtreeToggles() {
  sidebarBody.querySelectorAll('.sb-subtree-header').forEach(header => {
    header.addEventListener('click', () => {
      const subtree = header.dataset.subtree;
      const content = sidebarBody.querySelector(`[data-subtree-content="${subtree}"]`);
      if (!content) return;
      if (header.classList.contains('collapsed')) {
        header.classList.remove('collapsed');
        content.classList.remove('collapsed');
        content.style.maxHeight = content.scrollHeight + 'px';
      } else {
        header.classList.add('collapsed');
        content.classList.add('collapsed');
      }
    });
  });
  // 默认展开子树
  sidebarBody.querySelectorAll('.sb-subtree-content').forEach(el => {
    el.style.maxHeight = el.scrollHeight + 'px';
  });
}
bindSubtreeToggles();

// ===== 历史面板 =====
const toolHistory = document.getElementById('toolHistory');
const historyPanel = document.getElementById('historyPanel');
const historyPanelClose = document.getElementById('historyPanelClose');
const historyPanelBody = document.getElementById('historyPanelBody');
const collapsedGroups = new Set();

// 记录面板状态：text = 文字会话列表；call = 面对面按日列表；call-replay = 面对面某日回放
let historyTab = 'text';
let callReplayDate = null;

function setHistoryTab(tab) {
  historyTab = tab;
  callReplayDate = null;
  document.querySelectorAll('.history-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.histab === tab);
  });
  renderHistoryPanel();
}

// 页签绑定（一次）
document.querySelectorAll('.history-tab').forEach(btn => {
  btn.addEventListener('click', () => setHistoryTab(btn.dataset.histab));
});

function renderHistoryPanel() {
  if (historyTab === 'call') return renderCallPanel();
  callReplayDate = null;
  renderTextPanel();
}

function renderTextPanel() {
  const groups = groupSessionsByDay();
  const currentId = getCurrentSessionId();
  let html = '';

  for (const group of groups) {
    const isCollapsed = collapsedGroups.has(group.label);
    html += `<div class="session-group">`;
    html += `<div class="session-group-header${isCollapsed ? ' collapsed' : ''}" data-group="${group.label}">`;
    html += `<span class="arrow">▾</span>${group.label}`;
    html += `</div>`;
    html += `<div class="session-group-list${isCollapsed ? ' collapsed' : ''}" data-group-list="${group.label}">`;

    for (const s of group.sessions) {
      const isActive = s.id === currentId;
      html += `<div class="session-item${isActive ? ' active' : ''}" data-session-id="${s.id}">`;
      html += `<span class="session-item-title">${escapeHtml(s.title)}</span>`;
      html += `<button type="button" class="delete-btn" data-delete-id="${s.id}" title="删除">✕</button>`;
      html += `</div>`;
    }

    html += `</div></div>`;
  }

  if (groups.length === 0) {
    html = `<div style="padding:20px 14px;font-size:12px;color:rgba(138,126,114,0.35);text-align:center;letter-spacing:1px;">暂无对话</div>`;
  }

  historyPanelBody.innerHTML = html;

  // 设置未折叠分组的 max-height
  historyPanelBody.querySelectorAll('.session-group-list:not(.collapsed)').forEach(el => {
    el.style.maxHeight = el.scrollHeight + 'px';
  });

  bindHistoryEvents();
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function bindHistoryEvents() {
  // 分组头折叠/展开
  historyPanelBody.querySelectorAll('.session-group-header').forEach(header => {
    header.addEventListener('click', () => {
      const label = header.dataset.group;
      const list = historyPanelBody.querySelector(`[data-group-list="${label}"]`);
      if (collapsedGroups.has(label)) {
        collapsedGroups.delete(label);
        header.classList.remove('collapsed');
        list.classList.remove('collapsed');
        list.style.maxHeight = list.scrollHeight + 'px';
      } else {
        collapsedGroups.add(label);
        header.classList.add('collapsed');
        list.classList.add('collapsed');
      }
    });
  });

  // 会话项切换
  historyPanelBody.querySelectorAll('.session-item').forEach(item => {
    item.addEventListener('click', (e) => {
      if (e.target.classList.contains('delete-btn')) return;
      const id = item.dataset.sessionId;
      if (id === getCurrentSessionId()) return;
      doSwitchSession(id);
    });
  });

  // 删除按钮
  historyPanelBody.querySelectorAll('.delete-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.deleteId;
      if (confirm('删除这个对话？')) {
        doDeleteSession(id);
      }
    });
  });
}

// 切换会话
function doSwitchSession(id) {
  const msgs = switchSession(id);
  if (msgs) {
    messages.length = 0;
    messages.push(...msgs);
    rerenderChatArea();
    renderHistoryPanel();
  }
}

// 删除会话
function doDeleteSession(id) {
  const result = deleteSession(id);
  if (result) {
    messages.length = 0;
    messages.push(...result);
    rerenderChatArea();
  }
  renderHistoryPanel();
}

// ===== 面对面 Tab：按日列表 + 某日回放 =====

function callDayLabel(date) {
  const parts = String(date).split('-').map(Number);
  return `${parts[1]}月${parts[2]}日`;
}

function renderCallPanel() {
  if (callReplayDate) return renderCallReplay();

  const groups = groupCallHistoryByDay();
  let html = '';

  for (const group of groups) {
    const isCollapsed = collapsedGroups.has('call-' + group.label);
    html += `<div class="session-group">`;
    html += `<div class="session-group-header${isCollapsed ? ' collapsed' : ''}" data-call-group="${group.label}">`;
    html += `<span class="arrow">▾</span>${group.label}`;
    html += `</div>`;
    html += `<div class="session-group-list${isCollapsed ? ' collapsed' : ''}" data-call-group-list="${group.label}">`;

    for (const item of group.items) {
      html += `<div class="session-item" data-call-date="${item.date}">`;
      html += `<span class="session-item-title">${callDayLabel(item.date)} · ${item.count} 条</span>`;
      html += `<button type="button" class="delete-btn" data-call-delete="${item.date}" title="删除">✕</button>`;
      html += `</div>`;
    }

    html += `</div></div>`;
  }

  if (!html) {
    html = `<div style="padding:20px 14px;font-size:12px;color:rgba(138,126,114,0.35);text-align:center;letter-spacing:1px;">还没有面对面的对话</div>`;
  }

  historyPanelBody.innerHTML = html;

  historyPanelBody.querySelectorAll('.session-group-list:not(.collapsed)').forEach(el => {
    el.style.maxHeight = el.scrollHeight + 'px';
  });

  // 分组折叠
  historyPanelBody.querySelectorAll('[data-call-group]').forEach(header => {
    header.addEventListener('click', () => {
      const label = header.dataset.callGroup;
      const list = historyPanelBody.querySelector(`[data-call-group-list="${label}"]`);
      if (collapsedGroups.has('call-' + label)) {
        collapsedGroups.delete('call-' + label);
        header.classList.remove('collapsed');
        list.classList.remove('collapsed');
        list.style.maxHeight = list.scrollHeight + 'px';
      } else {
        collapsedGroups.add('call-' + label);
        header.classList.add('collapsed');
        list.classList.add('collapsed');
      }
    });
  });

  // 某日回放
  historyPanelBody.querySelectorAll('.session-item[data-call-date]').forEach(item => {
    item.addEventListener('click', (e) => {
      if (e.target.classList.contains('delete-btn')) return;
      callReplayDate = item.dataset.callDate;
      renderHistoryPanel();
    });
  });

  // 删除某日
  historyPanelBody.querySelectorAll('[data-call-delete]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const date = btn.dataset.callDelete;
      if (confirm(`删除 ${callDayLabel(date)} 的面对面记录？`)) {
        deleteCallDay(date);
        renderHistoryPanel();
      }
    });
  });
}

function renderCallReplay() {
  const msgs = getCallDayMessages(callReplayDate);
  let html = `<div class="call-replay-header">`;
  html += `<button type="button" class="call-replay-back" id="callReplayBack">← 返回</button>`;
  html += `<span>${callDayLabel(callReplayDate)} · ${msgs.length} 条</span>`;
  html += `</div>`;
  html += `<div class="call-replay-body">`;

  if (msgs.length === 0) {
    html += `<div style="padding:20px 14px;font-size:12px;color:rgba(138,126,114,0.35);text-align:center;">这一天没有对话</div>`;
  }
  for (const m of msgs) {
    const isUser = m.role === 'user';
    html += `<div class="call-replay-msg ${isUser ? 'user' : 'assistant'}">`;
    html += `<span class="call-replay-role">${isUser ? '你' : '观澄'}</span>`;
    html += `<p>${escapeHtml(String(m.content || ''))}</p>`;
    html += `</div>`;
  }
  html += `</div>`;

  historyPanelBody.innerHTML = html;

  const back = document.getElementById('callReplayBack');
  if (back) back.addEventListener('click', () => {
    callReplayDate = null;
    renderHistoryPanel();
  });
}

// 历史 panel toggle
if (toolHistory) {
  toolHistory.addEventListener('click', () => {
    historyPanel.classList.toggle('hidden');
    if (!historyPanel.classList.contains('hidden')) {
      renderHistoryPanel();
    }
  });
}
if (historyPanelClose) {
  historyPanelClose.addEventListener('click', () => {
    historyPanel.classList.add('hidden');
  });
}

// 点击外部关闭历史面板
document.addEventListener('click', (e) => {
  if (historyPanel && !historyPanel.classList.contains('hidden') &&
      !historyPanel.contains(e.target) && e.target !== toolHistory && !toolHistory.contains(e.target)) {
    historyPanel.classList.add('hidden');
  }
});

// ===== 新对话 =====
const newChatBtn = document.getElementById('newChatBtn');
if (newChatBtn) {
  newChatBtn.addEventListener('click', () => {
    saveCurrentMessages(messages);
    const id = createSession();
    messages.length = 0;
    rerenderChatArea();
    // 关闭历史面板
    if (historyPanel) historyPanel.classList.add('hidden');
    const msgInput = document.getElementById('msgInput');
    if (msgInput) msgInput.focus();
  });
}

// ===== 侧栏折叠/展开 =====
if (sidebarToggleClose) {
  sidebarToggleClose.addEventListener('click', () => {
    sidebar.classList.add('collapsed');
    sidebarToggleOpen.style.display = 'flex';
  });
}
if (sidebarToggleOpen) {
  sidebarToggleOpen.addEventListener('click', () => {
    sidebar.classList.remove('collapsed');
    sidebarToggleOpen.style.display = 'none';
  });
}

// ===== 重新渲染聊天区 =====
function rerenderChatArea() {
  const chatArea = document.getElementById('chatArea');
  if (!chatArea) return;
  chatArea.innerHTML = '';

  if (messages.length === 0) {
    chatArea.innerHTML = `
      <div class="welcome">
        <div class="sword-deco">○</div>
        <blockquote>墨在纸上，你想写什么？</blockquote>
        <div class="divider"></div>
        <p class="hint">不言时，我是一团墨。开口时，墨便成了字。需要时，我会去翻笔记、望向窗外。</p>
      </div>`;
    return;
  }

  messages.forEach(m => {
    if (typeof addChatBubble === 'function') {
      addChatBubble(m.role, m.content);
    }
  });

  chatArea.scrollTop = chatArea.scrollHeight;
}

// ===== 初始化 =====
ensureSession();

// 迁移旧消息
(function migrateOldMessages() {
  const currentId = getCurrentSessionId();
  const currentMsgs = getSessionMessages(currentId);
  if (currentMsgs.length === 0 && messages.length > 0) {
    saveSessionMessages(currentId, messages);
    updateSessionMeta(currentId, messages);
  }
})();

// ===== 工具区交互 =====
const toolToggles = { search: true, knowledge: true, mcp: false };

function toggleTool(name, el) {
  toolToggles[name] = !toolToggles[name];
  el.classList.toggle('on', toolToggles[name]);
  if (typeof bus !== 'undefined' && bus.emit) {
    bus.emit('tool:toggle', { name, enabled: toolToggles[name] });
  }
}

const searchToggle = document.getElementById('searchToggle');
if (searchToggle) {
  searchToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleTool('search', searchToggle);
  });
}

// 知识库（待接入，暂无 toggle）

const mcpToggle = document.getElementById('mcpToggle');
if (mcpToggle) {
  mcpToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleTool('mcp', mcpToggle);
  });
}

// ===== 工具面板展开系统 =====
const toolPanel = document.getElementById('toolPanel');
const toolPanelBody = document.getElementById('toolPanelBody');
let activeToolPanel = null;

// 工具选项定义
const TOOL_OPTIONS = {
  search: [
    { icon: '🔍', label: 'Google', action: 'google' },
    { icon: '🌐', label: 'Bing', action: 'bing' },
    { icon: '🅱️', label: '百度', action: 'baidu' },
    { icon: '🔬', label: 'Deep Search', action: 'deep' },
    { icon: '✦', label: 'Exa MCP', action: 'exa' },
    { icon: '✕', label: '退出搜索', action: 'exit' },
  ],
  upload: [
    { icon: '🖼️', label: '图片', action: 'image' },
    { icon: '📄', label: '文档', action: 'file' },
    { icon: '📋', label: '剪贴板', action: 'clipboard' },
  ],
  knowledge: [
    { icon: '📚', label: '笔记', action: 'notes' },
    { icon: '🗂️', label: '档案', action: 'archive' },
  ],
  mcp: [
    { icon: '⚡', label: 'MCP 管理', action: 'manage' },
  ],
};

function openToolPanel(toolId) {
  if (activeToolPanel === toolId) {
    // 再次点击同一按钮 → 关闭
    closeToolPanel();
    return;
  }
  activeToolPanel = toolId;
  const options = TOOL_OPTIONS[toolId];
  if (!options || !toolPanel || !toolPanelBody) return;

  toolPanelBody.innerHTML = options.map(o =>
    `<div class="tool-option" data-action="${o.action}"><span class="opt-icon">${o.icon}</span><span>${o.label}</span></div>`
  ).join('');
  toolPanel.classList.remove('hidden');

  // 绑定选项点击
  toolPanelBody.querySelectorAll('.tool-option').forEach(opt => {
    opt.addEventListener('click', () => {
      const action = opt.dataset.action;
      handleToolAction(toolId, action);
    });
  });
}

function closeToolPanel() {
  activeToolPanel = null;
  if (toolPanel) toolPanel.classList.add('hidden');
}

function handleToolAction(toolId, action) {
  const msgInput = document.getElementById('msgInput');
  closeToolPanel();

  if (toolId === 'search') {
    if (action === 'exit') {
      window._searchEngine = null;
      bus.emit('search:exit', {});
      return;
    }
    // 进入搜索环境（持续模式）：之后每条输入都执行搜索，直到退出
    window._searchEngine = action;
    bus.emit('search:enter', { engine: action });
  } else if (toolId === 'upload') {
    if (action === 'image') {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = 'image/*';
      input.onchange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        // 触发 paste 处理逻辑
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof window.getPendingImages === 'undefined') {
            // 直接插入输入框
            if (msgInput) { msgInput.value = `上传了图片: ${file.name}`; msgInput.focus(); }
          }
        };
        reader.readAsDataURL(file);
      };
      input.click();
    } else if (action === 'file') {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = '.txt,.md,.pdf,.doc,.docx,.json,.csv';
      input.onchange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        if (msgInput) { msgInput.value = `上传了文件: ${file.name}，请阅读分析。`; msgInput.focus(); }
        console.log('📎 文件:', file.name, file.size, 'bytes');
      };
      input.click();
    } else if (action === 'clipboard') {
      // 读取剪贴板
      navigator.clipboard.readText().then(text => {
        if (msgInput && text) { msgInput.value = text; msgInput.focus(); }
      }).catch(() => {});
    }
  } else if (toolId === 'knowledge') {
    if (msgInput) { msgInput.value = action === 'notes' ? '翻笔记：' : '查档案：'; msgInput.focus(); }
    // 后端 /api/knowledge 接管
    window._knowledgeAction = action;
  } else if (toolId === 'mcp') {
    // 后端 /api/mcp 接管
    fetch('/api/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'list' }),
    }).then(r => r.ok ? r.json() : null).then(data => {
      if (data && data.note) console.log('⚡ MCP:', data.note);
    }).catch(() => {});
  }
}

// 搜索按钮 → 展开面板
const toolSearch = document.getElementById('toolSearch');
if (toolSearch) {
  toolSearch.addEventListener('click', (e) => {
    // 点的是 toggle，不是按钮本身
    if (e.target.classList.contains('tool-toggle')) return;
    openToolPanel('search');
  });
}

// 上传按钮 → 展开面板
const toolUpload = document.getElementById('toolUpload');
if (toolUpload) {
  toolUpload.addEventListener('click', () => openToolPanel('upload'));
}

// 知识库按钮
const toolKnowledge = document.getElementById('toolKnowledge');
if (toolKnowledge) {
  toolKnowledge.addEventListener('click', () => openToolPanel('knowledge'));
}

// MCP 按钮
const toolMcp = document.getElementById('toolMcp');
if (toolMcp) {
  toolMcp.addEventListener('click', (e) => {
    if (e.target.classList.contains('tool-toggle')) return;
    openToolPanel('mcp');
  });
}

// 点击输入框或聊天区时关闭工具面板
var msgInput = document.getElementById('msgInput');
if (msgInput) {
  msgInput.addEventListener('focus', closeToolPanel);
}

window.getToolState = () => toolToggles;

// ===== 侧栏拖拽调宽 =====
const sidebarResize = document.getElementById('sidebarResize');
const SIDEBAR_MIN = 180, SIDEBAR_MAX = 420;
let isResizing = false;

if (sidebarResize) {
  sidebarResize.addEventListener('mousedown', (e) => {
    e.preventDefault();
    isResizing = true;
    sidebarResize.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  });

  document.addEventListener('mousemove', (e) => {
    if (!isResizing) return;
    const newWidth = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, e.clientX));
    sidebar.style.width = newWidth + 'px';
    sidebar.style.minWidth = newWidth + 'px';
    sidebar.style.transition = 'none'; // 拖拽时禁用动画
  });

  document.addEventListener('mouseup', () => {
    if (!isResizing) return;
    isResizing = false;
    sidebarResize.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    sidebar.style.transition = ''; // 恢复动画
  });
}

console.log('📋 sidebar.js 已加载');
