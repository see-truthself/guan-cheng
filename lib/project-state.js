/**
 * lib/project-state.js — 项目状态追踪（L3 的"我在做什么"）
 *
 * 问答：
 *   - 我在做什么？什么项目？
 *   - 项目状态怎样？卡点？下一步？
 *   - 每天早上回想 → 看项目状态 → 知道该干啥
 *
 * 数据：data/project-state.json
 * 结构：
 *   {
 *     current: { name, status, progress, blockers, nextSteps, updatedAt },
 *     recent: [ { name, status, updatedAt } ],  // 最近活跃的项目（最多 5 个）
 *   }
 *
 * status 枚举：active / blocked / done / on_hold
 */

const fs = require('fs');
const path = require('path');

const FILE = 'project-state.json';

const STATUSES = Object.freeze(['active', 'blocked', 'done', 'on_hold']);

const DEFAULT = {
  current: null,
  recent: [],
};

function filePath(dataDir) {
  return path.join(dataDir, FILE);
}

function load(dataDir) {
  const fp = filePath(dataDir);
  try {
    if (fs.existsSync(fp)) {
      return JSON.parse(fs.readFileSync(fp, 'utf-8'));
    }
  } catch (e) { /* 静默 */ }
  return { ...DEFAULT };
}

function save(dataDir, state) {
  const fp = filePath(dataDir);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, JSON.stringify(state, null, 2), 'utf-8');
}

/**
 * 更新当前项目状态。
 * @param {string} dataDir
 * @param {object} opts
 * @param {string} opts.name 项目名
 * @param {string} [opts.status='active'] 状态
 * @param {string} [opts.progress=''] 进度描述
 * @param {string[]} [opts.blockers=[]] 卡点
 * @param {string[]} [opts.nextSteps=[]] 下一步
 */
function updateCurrent(dataDir, opts = {}) {
  const state = load(dataDir);
  const name = opts.name || state.current?.name || '未命名项目';
  const status = STATUSES.includes(opts.status) ? opts.status : 'active';

  state.current = {
    name,
    status,
    progress: opts.progress || state.current?.progress || '',
    blockers: Array.isArray(opts.blockers) ? opts.blockers : [],
    nextSteps: Array.isArray(opts.nextSteps) ? opts.nextSteps : [],
    updatedAt: Date.now(),
  };

  // 更新 recent 列表（去重，最多 5 个）
  state.recent = state.recent.filter(p => p.name !== name);
  state.recent.unshift({ name, status, updatedAt: Date.now() });
  state.recent = state.recent.slice(0, 5);

  save(dataDir, state);
  return state;
}

/**
 * 获取当前项目状态 + 最近项目。
 */
function getStatus(dataDir) {
  return load(dataDir);
}

/**
 * 给 system prompt 的项目上下文块。
 * 观澄知道"他现在在做什么" → 问候/搭话时能自然提及。
 */
function promptBlock(dataDir) {
  const state = load(dataDir);
  if (!state.current) return '';

  const c = state.current;
  const parts = [`【当前项目】${c.name}（${c.status}）`];
  if (c.progress) parts.push(`进度：${c.progress}`);
  if (c.blockers.length) parts.push(`卡点：${c.blockers.join('；')}`);
  if (c.nextSteps.length) parts.push(`下一步：${c.nextSteps.join('；')}`);

  return parts.join('\n');
}

/**
 * 标记项目完成。
 */
function markDone(dataDir, name) {
  const state = load(dataDir);
  if (state.current && (!name || state.current.name === name)) {
    state.current.status = 'done';
    state.current.updatedAt = Date.now();
  }
  // recent 里也更新
  for (const p of state.recent) {
    if (p.name === (name || state.current?.name)) {
      p.status = 'done';
      p.updatedAt = Date.now();
    }
  }
  save(dataDir, state);
  return state;
}

module.exports = {
  STATUSES,
  updateCurrent,
  getStatus,
  promptBlock,
  markDone,
  // 内部
  load,
  save,
};
