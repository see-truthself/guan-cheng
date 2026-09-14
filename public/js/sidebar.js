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

// 心跳参数（会随情绪变化）
let _hbRate = 1.0;    // 跳动频率倍率
let _hbAmp = 0.35;    // 跳动幅度
let _hbPhase = 0;      // 当前相位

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
    // 心跳参数按情绪调
    const rates  = { calm: 1.0, warm: 1.3, heavy: 0.7, anxious: 1.6, fierce: 1.8, crisis: 2.0 };
    const amps   = { calm: 0.25, warm: 0.35, heavy: 0.4, anxious: 0.5, fierce: 0.55, crisis: 0.65 };
    _hbRate = rates[type] || 1.0;
    _hbAmp  = amps[type]  || 0.35;
    // 更新文字
    const moodLabels = { calm: '平静', warm: '温暖', heavy: '沉重', anxious: '不安', fierce: '激昂', crisis: '紧迫' };
    if (sbHeartInfo) sbHeartInfo.textContent = `${moodLabels[type] || type} · ${score}`;
  }).catch(() => {});
}

// 单个心跳波形（类似 EKG 的 PQRST）
function heartbeatWave(t) {
  // t: 0~1 一个心跳周期
  // 主峰（收缩）
  const p  = Math.exp(-Math.pow((t - 0.15) / 0.04, 2)) * 0.3;
  const qr = Math.exp(-Math.pow((t - 0.28) / 0.015, 2)) * (-0.15);
  const st = Math.exp(-Math.pow((t - 0.34) / 0.06, 2)) * 0.9;
  const tw = Math.exp(-Math.pow((t - 0.48) / 0.05, 2)) * 0.25;
  return p + qr + st + tw;
}

function drawHeartPulse(timestamp) {
  if (!sbHeartCanvas) return;
  const ctx = sbHeartCanvas.getContext('2d');
  const w = sbHeartCanvas.width, h = sbHeartCanvas.height;
  ctx.clearRect(0, 0, w, h);

  // 1. 历史趋势线（底层，半透明）
  const len = heartHistory.length;
  ctx.beginPath();
  for (let i = 0; i < len; i++) {
    const x = (i / (len - 1)) * w;
    const y = h - (heartHistory[i] / 100) * h * 0.6 - h * 0.15;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.strokeStyle = 'rgba(100,140,80,0.2)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 2. 心跳波形（动态扫描线，从右往左）
  const scanW = 60; // 扫描窗口宽度（px）
  const scanX = w - ((timestamp % 2000) / 2000) * (w + scanW) + scanW;
  const baseY = h * 0.5;
  const now = timestamp / 1000;

  ctx.beginPath();
  for (let i = 0; i < scanW; i++) {
    const x = scanX - i;
    if (x < 0) break;
    // 周期：基础周期1.2s × 情绪倍率
    const period = 1.2 / _hbRate;
    const t = ((now + i * 0.012) % period) / period;
    const beat = heartbeatWave(t) * _hbAmp * h;
    // 加入历史趋势的"基线偏移"
    const histIdx = Math.min(len - 1, Math.floor((1 - i / scanW) * (len - 1)));
    const baseline = h - (heartHistory[histIdx] / 100) * h * 0.6 - h * 0.15;
    const y = baseline - beat;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.strokeStyle = 'rgba(120,160,70,0.85)';
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();

  // 3. 扫描头光点
  if (scanX > 0 && scanX < w) {
    const t2 = ((now) % (1.2 / _hbRate)) / (1.2 / _hbRate);
    const beatVal = heartbeatWave(t2) * _hbAmp * h;
    const histIdx2 = Math.min(len - 1, Math.floor((1) * (len - 1)));
    const baseAtHead = h - (heartHistory[histIdx2] / 100) * h * 0.6 - h * 0.15;
    const dotY = baseAtHead - beatVal;

    // 光晕
    ctx.beginPath();
    ctx.arc(scanX, dotY, 5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(140,180,80,0.2)';
    ctx.fill();
    // 实点
    ctx.beginPath();
    ctx.arc(scanX, dotY, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(140,180,80,0.9)';
    ctx.fill();
  }

  // 4. 背景基线
  ctx.beginPath();
  ctx.moveTo(0, h * 0.5);
  ctx.lineTo(w, h * 0.5);
  ctx.strokeStyle = 'rgba(100,140,80,0.08)';
  ctx.lineWidth = 1;
  ctx.stroke();

  requestAnimationFrame(drawHeartPulse);
}

// 启动：5 秒刷新数据 + requestAnimationFrame 连续画
renderHeartSection();
setInterval(renderHeartSection, 5000);
requestAnimationFrame(drawHeartPulse);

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
// 按能力地图思路只留真实落地的工作流：总结/翻译/写诗等通用 prompt 模板已删（对话本身就能做，非独立能力）
const DEFAULT_SKILLS = [];

// 预置工具（可复用的 function 模板）— 只留有真实后端实现的
// 已删：calculator（无实现）、deep-read（描述的"深度阅读+摘要"无对应实现，api 指向的 /api/knowledge 实为笔记检索）
const DEFAULT_TOOLS = [
  { id: 'web-search', name: '搜索', desc: 'web search', icon: '🔍', api: '/api/search' },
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
  // 保留技能树/工具树/插件墙容器，不被 innerHTML 吞掉
  el.innerHTML = abilityHTML
    + `<div class="sb-subtree"><div class="sb-subtree-header" data-subtree="skills"><span class="arrow">▹</span>技能树</div><div class="sb-subtree-content" data-subtree-content="skills"></div></div>`
    + `<div class="sb-subtree"><div class="sb-subtree-header" data-subtree="tools"><span class="arrow">▹</span>工具树</div><div class="sb-subtree-content" data-subtree-content="tools"></div></div>`
    + `<div class="sb-subtree"><div class="sb-subtree-header" data-subtree="plugins"><span class="arrow">▹</span>插件墙</div><div class="sb-subtree-content" data-subtree-content="plugins"></div></div>`;
  // 重新算 maxHeight
  if (!el.classList.contains('collapsed')) el.style.maxHeight = el.scrollHeight + 'px';
  // 技能/工具/插件重新渲染（容器刚刚重建）
  renderSkillsSection();
  renderToolsSection();
  renderPluginsSection();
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
  el.innerHTML = skills.length
    ? skills.map(s =>
      `<div class="sb-skill-item" data-skill-id="${s.id}" title="${s.prompt}">
        <span class="sb-skill-icon">${s.icon}</span>
        <span>${s.name}</span>
      </div>`
    ).join('')
    : `<div class="sb-subtree-empty">尚无技能</div>`;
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
  el.innerHTML = tools.length
    ? tools.map(t =>
      `<div class="sb-tool-item" data-tool-id="${t.id}" title="${t.desc || ''}">
        <span class="sb-skill-icon">${t.icon}</span>
        <span>${t.name}</span>
        ${t.api ? '<span class="sb-tool-api">→</span>' : ''}
      </div>`
    ).join('')
    : `<div class="sb-subtree-empty">尚无工具</div>`;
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

// 插件墙：外部接入点（API provider / MCP 服务等）的展示位
// 数据源待接：/api/mcp describe() 或插件目录扫描（设计见 docs/modes-and-skills-plan.md）
function renderPluginsSection() {
  const el = sidebarBody.querySelector('[data-subtree-content="plugins"]');
  if (!el) return;
  el.innerHTML = `<div class="sb-subtree-empty">尚无插件</div>`;
  if (!el.classList.contains('collapsed')) el.style.maxHeight = el.scrollHeight + 'px';
}

// ===== 能力子树折叠（技能树/工具树/插件墙） =====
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

// ===== 历史面板（对话卡片查看器）=====
const toolHistory = document.getElementById('toolHistory');
const historyPanel = document.getElementById('historyPanel');
const historyPanelClose = document.getElementById('historyPanelClose');
const historyPanelBody = document.getElementById('historyPanelBody');
const historySearch = document.getElementById('historySearch');
const collapsedGroups = new Set();

let historyTab = 'text';
let searchKeyword = '';

function setHistoryTab(tab) {
  historyTab = tab;
  searchKeyword = '';
  if (historySearch) historySearch.value = '';
  document.querySelectorAll('.history-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.histab === tab);
  });
  renderHistoryPanel();
}

document.querySelectorAll('.history-tab').forEach(btn => {
  btn.addEventListener('click', () => setHistoryTab(btn.dataset.histab));
});

if (historySearch) {
  historySearch.addEventListener('input', (e) => {
    searchKeyword = e.target.value.trim();
    renderHistoryPanel();
  });
}

function renderHistoryPanel() {
  if (historyTab === 'call') return renderCallPanel();
  renderTextPanel();
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ===== 文字会话：列表式（点击直接跳到对话框）=====
function renderTextPanel() {
  const groups = groupSessionsByDay('chat'); // 只显示工作台文字会话
  const currentId = getCurrentSessionId();
  let html = '';

  for (const group of groups) {
    const isCollapsed = collapsedGroups.has('text-' + group.label);
    html += `<div class="session-group">`;
    html += `<div class="session-group-header${isCollapsed ? ' collapsed' : ''}" data-group="${group.label}" data-group-type="text">`;
    html += `<span class="arrow">▾</span>${group.label}`;
    html += `<span class="session-group-count">${group.sessions.length} 段</span>`;
    html += `</div>`;
    html += `<div class="session-group-list${isCollapsed ? ' collapsed' : ''}" data-group-list="${group.label}">`;

    let sessions = group.sessions;
    if (searchKeyword) {
      sessions = sessions.filter(s => s.title && s.title.includes(searchKeyword));
    }

    for (const s of sessions) {
      const isActive = s.id === currentId;
      html += `<div class="session-item${isActive ? ' active' : ''}" data-session-id="${s.id}">`;
      html += `<span class="session-item-title">${escapeHtml(s.title)}</span>`;
      html += `<span class="session-item-meta">${s.messageCount || 0} 条</span>`;
      html += `<button type="button" class="delete-btn" data-delete-id="${s.id}" title="删除">✕</button>`;
      html += `</div>`;
    }

    html += `</div></div>`;
  }

  if (!html) {
    html = searchKeyword
      ? `<div class="conv-empty">没有找到包含「${escapeHtml(searchKeyword)}」的对话</div>`
      : `<div class="conv-empty">暂无对话</div>`;
  }

  historyPanelBody.innerHTML = html;

  historyPanelBody.querySelectorAll('.session-group-list:not(.collapsed)').forEach(el => {
    el.style.maxHeight = el.scrollHeight + 'px';
  });

  bindTextPanelEvents();
}

function renderSessionPreview(sessionId) {
  // 优先从内存 messages 读（服务端加载的），降级到 localStorage
  let msgs = [];
  if (typeof messages !== 'undefined' && Array.isArray(messages)) {
    const currentId = getCurrentSessionId && getCurrentSessionId();
    if (sessionId === currentId) {
      msgs = messages;
    }
  }
  if (msgs.length === 0) {
    msgs = getSessionMessages(sessionId);
  }
  if (msgs.length === 0) return '<div style="padding:8px;font-size:11px;color:rgba(138,126,114,0.35);">空对话</div>';
  const preview = msgs.slice(-20);
  return preview.map(m => {
    const role = m.role === 'user' ? '你' : '观澄';
    const content = (m.content || '').slice(0, 80);
    return `<div class="conv-card-msg ${m.role}"><div class="conv-card-msg-role">${role}</div>${escapeHtml(content)}${m.content && m.content.length > 80 ? '…' : ''}</div>`;
  }).join('');
}

function bindTextPanelEvents() {
  // 日期分组折叠
  historyPanelBody.querySelectorAll('[data-group-type="text"]').forEach(header => {
    header.addEventListener('click', () => {
      const label = header.dataset.group;
      const list = historyPanelBody.querySelector(`[data-group-list="${label}"]`);
      if (collapsedGroups.has('text-' + label)) {
        collapsedGroups.delete('text-' + label);
        header.classList.remove('collapsed');
        list.classList.remove('collapsed');
        list.style.maxHeight = list.scrollHeight + 'px';
      } else {
        collapsedGroups.add('text-' + label);
        header.classList.add('collapsed');
        list.classList.add('collapsed');
      }
    });
  });

  // 点击对话项 → 直接打开标签页
  historyPanelBody.querySelectorAll('.session-item[data-session-id]').forEach(item => {
    item.addEventListener('click', (e) => {
      if (e.target.classList.contains('delete-btn')) return;
      const id = item.dataset.sessionId;
      doSwitchSession(id);
      if (historyPanel) historyPanel.classList.add('hidden');
    });
  });

  // 删除按钮
  historyPanelBody.querySelectorAll('[data-delete-id]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.deleteId;
      if (confirm('删除这个对话？')) {
        doDeleteSession(id);
      }
    });
  });
}

// ===== 面对面：列表式（点击直接跳到回看）=====
function renderCallPanel() {
  const groups = groupCallHistoryByDay();
  let html = '';

  for (const group of groups) {
    const isCollapsed = collapsedGroups.has('call-' + group.label);
    html += `<div class="session-group">`;
    html += `<div class="session-group-header${isCollapsed ? ' collapsed' : ''}" data-group="${group.label}" data-group-type="call">`;
    html += `<span class="arrow">▾</span>${group.label}`;
    html += `<span class="session-group-count">${group.items.length} 天</span>`;
    html += `</div>`;
    html += `<div class="session-group-list${isCollapsed ? ' collapsed' : ''}" data-call-group-list="${group.label}">`;

    for (const item of group.items) {
      html += `<div class="session-item" data-call-date="${item.date}">`;
      html += `<span class="session-item-title">🐉 ${callDayLabel(item.date)}</span>`;
      html += `<span class="session-item-meta">${item.count} 条</span>`;
      html += `<button type="button" class="delete-btn" data-call-delete="${item.date}" title="删除">✕</button>`;
      html += `</div>`;
    }

    html += `</div></div>`;
  }

  if (!html) {
    html = searchKeyword
      ? `<div class="conv-empty">没有找到包含「${escapeHtml(searchKeyword)}」的记录</div>`
      : `<div class="conv-empty">还没有面对面的对话</div>`;
  }

  historyPanelBody.innerHTML = html;

  historyPanelBody.querySelectorAll('.session-group-list:not(.collapsed)').forEach(el => {
    el.style.maxHeight = el.scrollHeight + 'px';
  });

  // 日期分组折叠
  historyPanelBody.querySelectorAll('[data-group-type="call"]').forEach(header => {
    header.addEventListener('click', () => {
      const label = header.dataset.group;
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

  // 点击面对面项 → 直接打开回看标签
  historyPanelBody.querySelectorAll('.session-item[data-call-date]').forEach(item => {
    item.addEventListener('click', (e) => {
      if (e.target.classList.contains('delete-btn')) return;
      const date = item.dataset.callDate;
      if (typeof openCallDayView === 'function') openCallDayView(date);
      if (historyPanel) historyPanel.classList.add('hidden');
    });
  });

  // 删除按钮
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

function renderCallPreview(date, msgs) {
  if (!msgs || msgs.length === 0) return '<div style="padding:8px;font-size:11px;color:rgba(138,126,114,0.35);">无记录</div>';
  const preview = msgs.slice(-20);
  return preview.map(m => {
    const role = m.role === 'user' ? '你' : '观澄';
    const content = (m.content || '').slice(0, 80);
    return `<div class="conv-card-msg ${m.role}"><div class="conv-card-msg-role">${role}</div>${escapeHtml(content)}${m.content && m.content.length > 80 ? '…' : ''}</div>`;
  }).join('');
}

function callDayLabel(date) {
  const parts = String(date).split('-').map(Number);
  return `${parts[1]}月${parts[2]}日`;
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
    if (typeof createNewTextTab === 'function') {
      createNewTextTab();
    } else {
      saveCurrentMessages(messages);
      const id = createSession();
      messages.length = 0;
      rerenderChatArea();
    }
    if (historyPanel) historyPanel.classList.add('hidden');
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

  // addChatBubble 定义在 public/js/chat.js（全局函数），需保证 chat.js 先于本文件加载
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
    { icon: '🅱️', label: '百度', action: 'baidu' },
    { icon: '🔬', label: 'Deep Search', action: 'deep' },
    { icon: '✦', label: 'Exa MCP', action: 'exa' },
    { icon: '🔥', label: 'Firecrawl', action: 'firecrawl' },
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

// ===== 侧栏拖拽调宽（按比例） =====
const sidebarResize = document.getElementById('sidebarResize');
// 比例范围：20% ~ 40%（窗口宽度）
const SIDEBAR_RATIO_MIN = 0.20;
const SIDEBAR_RATIO_MAX = 0.40;
let isResizing = false;
let _sidebarRatio = 0.22; // 初始比例 22%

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
    const ratio = Math.min(SIDEBAR_RATIO_MAX, Math.max(SIDEBAR_RATIO_MIN, e.clientX / window.innerWidth));
    _sidebarRatio = ratio;
    const px = Math.round(window.innerWidth * ratio);
    sidebar.style.flexBasis = px + 'px';
    sidebar.style.width = px + 'px';
    sidebar.style.minWidth = px + 'px';
    sidebar.style.transition = 'none';
  });

  document.addEventListener('mouseup', () => {
    if (!isResizing) return;
    isResizing = false;
    sidebarResize.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    sidebar.style.transition = '';
  });
}

// ===== 窗口拉伸时侧栏等比增长 =====
// 按比例缩放：侧栏占窗口宽度的 _sidebarRatio，窗口变宽时侧栏等比变宽
function resizeSidebarForWindow() {
  if (!sidebar || sidebar.classList.contains('collapsed') || isResizing) return;
  const w = window.innerWidth;
  const px = Math.round(w * _sidebarRatio);
  sidebar.style.flexBasis = px + 'px';
  sidebar.style.width = px + 'px';
  sidebar.style.minWidth = px + 'px';
}

let _resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(_resizeTimer);
  _resizeTimer = setTimeout(resizeSidebarForWindow, 80);
});

// 首次加载初始化
resizeSidebarForWindow();

console.log('📋 sidebar.js 已加载');
