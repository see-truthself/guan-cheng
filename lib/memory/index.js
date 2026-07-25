/**
 * lib/memory/index.js — 三层记忆读写（CLI + Web 共用）
 *
 *   L1 — 用户画像（不变的东西）
 *   L2 — 经验/教训/智慧（从项目中沉淀的）
 *   L3 — 对话历史（后续接向量检索）
 *
 * 所有函数接受 dataDir 参数，调用方传入自己的数据目录。
 */

const fs = require('fs');
const path = require('path');

const L1_FILE = 'l1-profile.json';
const L2_FILE = 'l2-wisdom.jsonl';
const L3_FILE = 'l3-history.jsonl';

// ===== L1: 用户画像 =====

function loadL1(dataDir) {
  const fp = path.join(dataDir, L1_FILE);
  try {
    if (fs.existsSync(fp)) return JSON.parse(fs.readFileSync(fp, 'utf-8'));
  } catch {}
  return { name: '观澄', basics: '', preferences: [], goals: [], updatedAt: Date.now() };
}

function saveL1(dataDir, profile) {
  profile.updatedAt = Date.now();
  fs.mkdirSync(path.join(dataDir, path.dirname(L1_FILE)), { recursive: true });
  fs.writeFileSync(path.join(dataDir, L1_FILE), JSON.stringify(profile, null, 2), 'utf-8');
}

// ===== L2: 经验/教训/智慧 =====

function addL2(dataDir, entry) {
  const fp = path.join(dataDir, L2_FILE);
  const item = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
    source: entry.source || 'cli',
    category: entry.category || 'general',
    content: entry.content,
    tags: entry.tags || [],
  };
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.appendFileSync(fp, JSON.stringify(item) + '\n', 'utf-8');
  return item;
}

function getL2(dataDir, opts = {}) {
  const { category, tag, limit = 20 } = opts;
  const fp = path.join(dataDir, L2_FILE);
  let items = [];
  if (fs.existsSync(fp)) {
    const lines = fs.readFileSync(fp, 'utf-8').trim().split('\n').filter(Boolean);
    items = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  }
  if (category) items = items.filter(i => i.category === category);
  if (tag) items = items.filter(i => i.tags.includes(tag));
  return items.slice(-limit);
}

// ===== L3: 对话历史 =====

const { sanitizeMemoryEntry } = require('../memory-entry.js');

function addL3(dataDir, role, content, meta = {}) {
  const fp = path.join(dataDir, L3_FILE);
  let safeContent = content;
  try {
    safeContent = sanitizeMemoryEntry(content);
  } catch (e) {
    console.error('L3 清洗失败，跳过写入:', e.message);
    return null;
  }
  const item = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    role,
    content: safeContent,
    timestamp: Date.now(),
    ...meta,
  };
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.appendFileSync(fp, JSON.stringify(item) + '\n', 'utf-8');
  return item;
}

function getL3(dataDir, limit = 50) {
  const fp = path.join(dataDir, L3_FILE);
  if (!fs.existsSync(fp)) return [];
  const lines = fs.readFileSync(fp, 'utf-8').trim().split('\n').filter(Boolean);
  return lines.slice(-limit).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// ===== 记忆摘要（给 LLM 注入用）=====

function buildMemoryContext(dataDir, limit = 10) {
  const l1 = loadL1(dataDir);
  const l2 = getL2(dataDir, { limit: 5 });
  const l3 = getL3(dataDir, limit);

  const parts = [];

  if (l1.basics) parts.push(`【用户画像】\n${l1.basics}`);
  if (l1.preferences?.length) parts.push(`【偏好】${l1.preferences.join('；')}`);
  if (l1.goals?.length) parts.push(`【目标】${l1.goals.join('；')}`);

  if (l2.length) {
    const wisdom = l2.map(w => `[${w.category}] ${w.content}`).join('\n');
    parts.push(`【经验教训】\n${wisdom}`);
  }

  if (l3.length) {
    const recent = l3.slice(-5).map(m => `${m.role === 'user' ? '观澄' : '我'}: ${m.content.slice(0, 100)}`).join('\n');
    parts.push(`【最近对话】\n${recent}`);
  }

  return parts.join('\n\n');
}

module.exports = {
  loadL1, saveL1,
  addL2, getL2,
  addL3, getL3,
  buildMemoryContext,
};
