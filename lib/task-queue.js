/**
 * lib/task-queue.js — TaskQueue 读写 API（V7.1 雏形，Loop C 的口粮槽）
 *
 * 三 Loop 规划：A 产生慢活（"回头帮我研究 X"）→ 队列 → V7.2 的 work-loop 消化。
 * 单写者纪律：本模块只提供读写原语；"状态流转只归 C"由 V7.2 的消化器保证，
 * 启动时 recoverRunning() 把悬死的 running 复位为 pending（修正评审记账项）。
 *
 * 条目形如：
 *   { id, task, source: 'chat'|'dream'|'manual', status: 'pending',
 *     createdAt, attempts: 0, lastTriedAt: 0, note: '' }
 * status: pending → running → done | failed（append-only：不改历史行，状态变迁追加新行，
 *   读取时按 id 取最新一条——失败也是信息，不删除不丢失）
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const QUEUE_FILE = 'task-queue.jsonl';
const QUEUE_PATH = path.join(__dirname, '..', 'data', QUEUE_FILE);
const MAX_QUEUE_DEPTH = 100; // 队列深度上限（铁律：B 定期清淤前的硬顶）

function readAll(queuePath = QUEUE_PATH) {
  try {
    const lines = fs.readFileSync(queuePath, 'utf-8').split(/\r?\n/).filter(Boolean);
    return lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

/** 按 id 去重取最新：append-only 模型下的"当前状态"视图 */
function currentEntries(queuePath = QUEUE_PATH) {
  const byId = new Map();
  for (const e of readAll(queuePath)) byId.set(e.id, e);
  return [...byId.values()];
}

/** 只负责追加事件；容量限制只在种任务时检查，绝不能卡住状态迁移。 */
function append(entry, queuePath = QUEUE_PATH) {
  fs.mkdirSync(path.dirname(queuePath), { recursive: true });
  fs.appendFileSync(queuePath, JSON.stringify(entry) + '\n', 'utf-8');
  return { ok: true, entry };
}

/**
 * 种任务（A 的出口 / dream 的出口共用）。
 * @param {string} task 自然语言任务描述
 * @param {object} [opts] { source, note }
 */
function addTask(task, opts = {}) {
  const t = String(task || '').trim();
  if (!t) return { ok: false, reason: '空任务' };
  const queuePath = opts.queuePath || QUEUE_PATH;
  // 同文去重：pending 里已有相同任务就不种
  const entries = currentEntries(queuePath);
  const dup = entries.find(e => e.status === 'pending' && e.task === t);
  if (dup) return { ok: false, reason: '已有相同任务在队', entry: dup };
  const active = entries.filter(e => e.status === 'pending' || e.status === 'running');
  if (active.length >= MAX_QUEUE_DEPTH) {
    return { ok: false, reason: `队列已满（${active.length}/${MAX_QUEUE_DEPTH}）` };
  }
  return append({
    id: crypto.randomUUID().slice(0, 8),
    task: t,
    source: opts.source || 'chat',
    status: 'pending',
    createdAt: Date.now(),
    attempts: 0,
    lastTriedAt: 0,
    note: opts.note || '',
  }, queuePath);
}

/** 状态变迁（append 新行不改历史）。V7.2 的 C 独占调用；测试先行。 */
function transition(id, patch, opts = {}) {
  const queuePath = opts.queuePath || QUEUE_PATH;
  const cur = currentEntries(queuePath).find(e => e.id === id);
  if (!cur) return { ok: false, reason: '任务不存在' };
  return append({ ...cur, ...patch, id }, queuePath);
}

/** 服务启动时调用：崩溃遗留的 running 一律复位 pending（防悬死） */
function recoverRunning(opts = {}) {
  const queuePath = opts.queuePath || QUEUE_PATH;
  const hung = currentEntries(queuePath).filter(e => e.status === 'running');
  for (const e of hung) transition(e.id, { status: 'pending', note: (e.note || '') + ';重启复位' }, { queuePath });
  return { recovered: hung.length };
}

/** 队列概览（/api 与 A 回看用） */
function snapshot(opts = {}) {
  const cur = currentEntries(opts.queuePath || QUEUE_PATH);
  return {
    total: cur.length,
    pending: cur.filter(e => e.status === 'pending').length,
    running: cur.filter(e => e.status === 'running').length,
    done: cur.filter(e => e.status === 'done').length,
    failed: cur.filter(e => e.status === 'failed').length,
    entries: cur.slice(-20).reverse(),
  };
}

module.exports = { addTask, transition, recoverRunning, snapshot, currentEntries, QUEUE_PATH };
