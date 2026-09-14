/**
 * routes/misc.js — 其余路由
 *
 * /api/health, /api/project, /api/flash, /api/morning-brief, /api/evening-review,
 * /api/skills, /api/time, /api/heart, /api/confidant, /api/history,
 * /api/ui/*, /api/search, /api/mcp, /api/rhythm
 */

const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const memory = require('../lib/memory/index.js');
const state = require('../lib/state.js');
const projectState = require('../lib/project-state.js');
const flashIdeas = require('../lib/flash-ideas.js');
const dailyRhythm = require('../lib/daily-rhythm.js');
const skillTree = require('../lib/skill-tree.js');
const dreaming = require('../lib/dreaming.js');
const timeSense = require('../lib/time.js').createTime();
const { getSharedHeart } = require('../lib/heart.js');
const heart = getSharedHeart();
const { complete } = require('../lib/llm.js');
const obsidianRetrieval = require('../lib/obsidian-retrieval.js');
const webSearch = require('../lib/web-search.js');
const mcp = require('../lib/harness/mcp.js');
const taskQueue = require('../lib/task-queue.js');
const { stripMarkdownForSpeech } = require('../lib/speech.js');
const { loadConfidant } = require('../services/identity.js');
const uiStore = require('../lib/storage/ui-store.js');

const DATA_DIR = path.join(__dirname, '..', 'data');
const HEART_STATE_PATH = path.join(DATA_DIR, 'heart-state.json');

// 恢复心状态
try {
  if (fs.existsSync(HEART_STATE_PATH)) {
    const saved = JSON.parse(fs.readFileSync(HEART_STATE_PATH, 'utf-8'));
    heart.restore(saved);
  }
} catch (e) {}

const confidant = loadConfidant();

// ===== 健康检查 =====
router.get('/health', (req, res) => {
  res.json({ status: 'ok', name: confidant?.name || '观澄' });
});

// ===== 项目状态 =====
router.get('/project', (req, res) => res.json(projectState.getStatus(DATA_DIR)));

router.post('/project', (req, res) => {
  const { name, status, progress, blockers, nextSteps } = req.body || {};
  if (!name) return res.status(400).json({ error: '请提供 name' });
  const result = projectState.updateCurrent(DATA_DIR, { name, status, progress, blockers, nextSteps });
  res.json({ ok: true, current: result.current });
});

// ===== 闪念 =====
router.post('/flash', (req, res) => {
  const { content, source } = req.body || {};
  if (!content || typeof content !== 'string') return res.status(400).json({ error: '请提供 content' });
  const item = flashIdeas.capture(DATA_DIR, content, source || 'chat');
  if (!item) return res.status(400).json({ error: '内容为空' });
  res.json({ ok: true, id: item.id });
});

router.get('/flash', (req, res) => {
  const { status, limit } = req.query;
  res.json(flashIdeas.list(DATA_DIR, { status, limit: limit ? Number(limit) : 20 }));
});

router.post('/flash/:id/confirm', (req, res) => {
  const { id } = req.params;
  const result = flashIdeas.confirm(DATA_DIR, id);
  if (result.confirmed && result.content) {
    try {
      memory.proposeMemory(DATA_DIR, {
        content: result.content, category: 'wisdom', source: 'life',
        importance: 70, proposedBy: 'flash-confirmed',
      });
    } catch (e) { /* 静默 */ }
  }
  res.json(result);
});

// ===== 日节律 =====
router.get('/morning-brief', (req, res) => res.json(dailyRhythm.morningBrief(DATA_DIR)));

router.get('/evening-review', (req, res) => {
  const review = dailyRhythm.eveningReview(DATA_DIR);
  res.json(review);
  dreaming.dreamIfDue(DATA_DIR).catch(e => console.error('[梦] 调度失败:', e.message));
});

// ===== 技能树 =====
router.get('/skills', (req, res) => res.json(skillTree.listAll(DATA_DIR)));

router.post('/skills', (req, res) => {
  const { id, name, domain, triggers, tools } = req.body || {};
  if (!name) return res.status(400).json({ error: '请提供 name' });
  const skill = skillTree.addSkill(DATA_DIR, { id, name, domain, triggers, tools });
  if (!skill) return res.status(409).json({ error: '技能已存在' });
  res.json({ ok: true, skill });
});

// ===== 时间上下文 =====
router.get('/time', (req, res) => res.json(timeSense.period()));

// ===== 心状态 =====
router.get('/heart', (req, res) => res.json({
  state: heart.getState(),
  ttsParams: heart.ttsParams(),
  promptHint: heart.moodHint(),
}));

// ===== 知己档案 =====
router.get('/confidant', (req, res) => {
  if (!confidant) return res.status(404).json({ error: '未配置' });
  res.json(confidant);
});

// ===== 历史消息 =====
router.get('/history', (req, res) => {
  try {
    const history = memory.getL3(DATA_DIR, 50);
    res.json(history.map(h => ({ role: h.role, content: h.content })));
  } catch (e) { res.json([]); }
});

// ===== 节奏（LLM 轻量判断该不该接话）=====
router.post('/rhythm', async (req, res) => {
  const { recent = [], lastUserText = '' } = req.body || {};
  if (!lastUserText || typeof lastUserText !== 'string') return res.status(400).json({ error: '缺少 lastUserText' });

  try {
    const historyLines = (Array.isArray(recent) ? recent.slice(-6) : [])
      .map(m => `${m.role === 'user' ? '他' : '观澄'}：${String(m.content || '').slice(0, 60)}`)
      .join('\n');
    const raw = (await complete([
      { role: 'system', content: '你是观澄。判断此刻该不该开口。只回答一个词：speak（接话）、listen（继续听）、silent（保持沉默）。不要解释。' },
      { role: 'user', content: `最近对话：\n${historyLines}\n\n他刚才说：${lastUserText.slice(0, 120)}\n\n现在沉默了一会儿。他是在等你接话，还是在思考/不想被打扰？` },
    ], { temperature: 0.2, max_tokens: 8 })).trim().toLowerCase();

    let action = 'listen';
    if (raw.includes('speak')) action = 'speak';
    else if (raw.includes('silent') || raw.includes('沉默')) action = 'silent';

    console.log(`[rhythm] "${lastUserText.slice(0, 20)}" → ${action}`);
    res.json({ action });
  } catch (err) {
    console.error('[rhythm] 判断失败:', err.message);
    res.json({ action: 'listen' });
  }
});

// ===== UI 会话持久化 =====
const SAFE_ID = /^[a-zA-Z0-9_-]{1,64}$/;

router.get('/ui/snapshot', (req, res) => {
  const sessions = {};
  for (const id of uiStore.listSessionIds()) sessions[id] = uiStore.read(`session-${id}`, []);
  res.json({
    sessionsList: uiStore.read('sessions-list', []),
    sessions, currentSessionId: uiStore.read('current-session', null),
    callHistory: uiStore.read('call-history', []), callToday: uiStore.read('call-today', []),
  });
});

router.post('/ui/import', (req, res) => {
  const { sessionsList = [], sessions = {}, currentSessionId = null, callHistory = [], callToday = [] } = req.body || {};
  if (!Array.isArray(sessionsList)) return res.status(400).json({ error: 'sessionsList 需为数组' });
  uiStore.write('sessions-list', sessionsList);
  if (currentSessionId && SAFE_ID.test(currentSessionId)) uiStore.write('current-session', currentSessionId);
  let imported = 0;
  for (const [id, msgs] of Object.entries(sessions)) {
    if (SAFE_ID.test(id) && Array.isArray(msgs)) { uiStore.write(`session-${id}`, msgs); imported++; }
  }
  uiStore.write('call-history', Array.isArray(callHistory) ? callHistory : []);
  uiStore.write('call-today', Array.isArray(callToday) ? callToday : []);
  res.json({ ok: true, imported });
});

router.put('/ui/sessions-list', (req, res) => {
  if (!Array.isArray(req.body)) return res.status(400).json({ error: '需为数组' });
  uiStore.write('sessions-list', req.body);
  res.json({ ok: true });
});

router.put('/ui/session/:id', (req, res) => {
  const { id } = req.params;
  if (!SAFE_ID.test(id)) return res.status(400).json({ error: '非法会话 id' });
  if (!Array.isArray(req.body)) return res.status(400).json({ error: '消息需为数组' });
  uiStore.write(`session-${id}`, req.body);
  res.json({ ok: true });
});

router.delete('/ui/session/:id', (req, res) => {
  const { id } = req.params;
  if (!SAFE_ID.test(id)) return res.status(400).json({ error: '非法会话 id' });
  uiStore.remove(`session-${id}`);
  res.json({ ok: true });
});

router.put('/ui/call-today', (req, res) => {
  if (!Array.isArray(req.body)) return res.status(400).json({ error: '需为数组' });
  uiStore.write('call-today', req.body);
  res.json({ ok: true });
});

router.delete('/ui/call-today', (req, res) => { uiStore.remove('call-today'); res.json({ ok: true }); });

router.put('/ui/call-history', (req, res) => {
  if (!Array.isArray(req.body)) return res.status(400).json({ error: '需为数组' });
  uiStore.write('call-history', req.body);
  res.json({ ok: true });
});

// ===== 搜索 =====
router.post('/search', async (req, res) => {
  const { query, engine = 'auto' } = req.body || {};
  if (!query) return res.status(400).json({ error: '缺少 query' });
  try {
    if (/^https?:\/\//i.test(query)) {
      const text = await webSearch.readPage(query);
      return res.json({ engine: 'read', query, results: [text], sources: [query] });
    }
    const out = await webSearch.searchForEngine(query, engine);
    // servedBy：实际服务的 provider——降级时 UI 如实标注，不冒用户点选引擎的名
    res.json({ engine, query, results: out ? [out.result] : [], source: out?.url, servedBy: out?.servedBy, note: out ? undefined : '所有搜索渠道均不可达' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== MCP 接入状态 =====
router.post('/mcp', (req, res) => {
  const { action = 'list' } = req.body || {};
  if (action === 'list') return res.json(mcp.describe());
  res.json({ action, note: `未知 action: ${action}` });
});

// ===== TaskQueue（Loop C 口粮槽，V7.1 雏形）=====
router.get('/task', (req, res) => res.json(taskQueue.snapshot()));
router.post('/task', (req, res) => {
  const { task, source } = req.body || {};
  const r = taskQueue.addTask(task, { source: source || 'manual' });
  if (!r.ok) return res.status(409).json(r);
  res.json(r);
});

module.exports = router;
