/**
 * lib/storage/ui-store.js — 会话 UI 结构的服务端存储
 *
 * 真相源边界（与 lib/memory 分工，避免双脑）：
 *   - 本模块：会话 UI 结构（多会话列表/每会话消息/面对面记录）——前端 localStorage 的持久化后端
 *   - lib/memory（events.jsonl / l1 / l2 / l3）：对话记忆真相源——与本模块互不读写、互不改写
 *   - lib/session（data/sessions/YYYY-MM-DD.jsonl）：warm-up 摘要流——与本模块无关
 *
 * 存储：data/ui-store/ 下每类一个 JSON 文件，键即文件名。
 * 纯存储，无业务逻辑；校验（如 sessionId 合法性）在路由层。
 */
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', 'data', 'ui-store');

function filePath(name) {
  return path.join(DIR, `${name}.json`);
}

function read(name, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath(name), 'utf-8'));
  } catch {
    return fallback;
  }
}

function write(name, data) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(filePath(name), JSON.stringify(data));
}

function remove(name) {
  try { fs.unlinkSync(filePath(name)); } catch { /* 不存在即成功 */ }
}

/** 列出所有会话消息文件的 id（文件名 session-<id>.json） */
function listSessionIds() {
  try {
    return fs.readdirSync(DIR)
      .filter(f => f.startsWith('session-') && f.endsWith('.json'))
      .map(f => f.slice('session-'.length, -'.json'.length));
  } catch {
    return [];
  }
}

module.exports = { read, write, remove, listSessionIds, DIR };
