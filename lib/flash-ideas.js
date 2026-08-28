/**
 * lib/flash-ideas.js — 灵光一现 / 闪念捕捉
 *
 * 灵光一现 ≠ L2 智慧：
 *   - L2 是沉淀过的经验（经过提炼、去重、冲突检测）
 *   - 闪念是未消化的灵感、直觉、"好主意"
 *   - 闪念可以后来被"确认"升格为 L2，也可以自然遗忘
 *
 * 数据：data/flash-ideas.jsonl（只追加）
 * 结构：
 *   { id, content, source, createdAt, status, confirmedAt? }
 *   status: 'fresh' | 'confirmed' | 'expired'
 *
 * 过期策略：超过 30 天且 status 仍为 fresh → 自动标 expired（选择性遗忘）
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = 'flash-ideas.jsonl';
const MAX_FRESH_DAYS = 30;

function filePath(dataDir) {
  return path.join(dataDir, FILE);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readAll(dataDir) {
  const fp = filePath(dataDir);
  if (!fs.existsSync(fp)) return [];
  return fs.readFileSync(fp, 'utf-8').trim().split('\n').filter(Boolean).map(line => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function append(dataDir, item) {
  const fp = filePath(dataDir);
  ensureDir(path.dirname(fp));
  fs.appendFileSync(fp, JSON.stringify(item) + '\n', 'utf-8');
}

/**
 * 捕捉一个闪念。
 * @param {string} dataDir
 * @param {string} content 闪念内容
 * @param {string} [source='chat'] 来源：chat / voice / manual
 * @returns {object} 创建的条目
 */
function capture(dataDir, content, source = 'chat') {
  const item = {
    id: `flash-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    content: String(content || '').trim(),
    source,
    createdAt: Date.now(),
    status: 'fresh',
  };

  if (!item.content) return null;

  append(dataDir, item);
  return item;
}

/**
 * 获取所有闪念（可选过滤）。
 * @param {object} [opts]
 * @param {string} [opts.status] 过滤状态
 * @param {number} [opts.limit=20] 最多返回条数
 */
function list(dataDir, opts = {}) {
  let items = readAll(dataDir);
  if (opts.status) items = items.filter(i => i.status === opts.status);
  // 最新的在前
  items.sort((a, b) => b.createdAt - a.createdAt);
  return items.slice(0, opts.limit || 20);
}

/**
 * 确认一个闪念 → 升格为 L2 智慧。
 * @param {string} dataDir
 * @param {string} id 闪念 ID
 * @returns {{ confirmed: boolean, id: string }}
 */
function confirm(dataDir, id) {
  const items = readAll(dataDir);
  const target = items.find(i => i.id === id);
  if (!target || target.status !== 'fresh') {
    return { confirmed: false, id };
  }

  target.status = 'confirmed';
  target.confirmedAt = Date.now();

  // 全量写回
  const fp = filePath(dataDir);
  fs.writeFileSync(fp, items.map(i => JSON.stringify(i)).join('\n') + '\n', 'utf-8');

  return { confirmed: true, id, content: target.content };
}

/**
 * 过期清理：超过 MAX_FRESH_DAYS 天且仍为 fresh → 标 expired。
 * 选择性遗忘的实现。
 * @param {string} dataDir
 * @returns {number} 过期条数
 */
function expireOld(dataDir) {
  const items = readAll(dataDir);
  const now = Date.now();
  let expiredCount = 0;

  for (const item of items) {
    if (item.status !== 'fresh') continue;
    const ageDays = (now - item.createdAt) / 86400000;
    if (ageDays > MAX_FRESH_DAYS) {
      item.status = 'expired';
      expiredCount++;
    }
  }

  if (expiredCount > 0) {
    const fp = filePath(dataDir);
    fs.writeFileSync(fp, items.map(i => JSON.stringify(i)).join('\n') + '\n', 'utf-8');
  }

  return expiredCount;
}

/**
 * 给 system prompt 的闪念提醒（只取最近 3 条 fresh）。
 */
function promptBlock(dataDir) {
  const fresh = list(dataDir, { status: 'fresh', limit: 3 });
  if (fresh.length === 0) return '';

  const lines = fresh.map(f => {
    const age = Math.round((Date.now() - f.createdAt) / 3600000);
    const ageStr = age < 24 ? `${age}小时前` : `${Math.round(age / 24)}天前`;
    return `- ${f.content}（${ageStr}）`;
  });

  return `【闪念待消化】\n${lines.join('\n')}`;
}

module.exports = {
  capture,
  list,
  confirm,
  expireOld,
  promptBlock,
};
