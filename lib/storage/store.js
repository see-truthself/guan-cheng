/**
 * lib/storage/store.js — JSONL 持久化（CLI + Web 共用）
 *
 * 一行一条 JSON，追加写入，支持读取和最近 N 条查询。
 */

const fs = require('fs');
const path = require('path');

/**
 * 确保目录和文件存在
 */
function ensureFile(filepath) {
  const dir = path.dirname(filepath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(filepath)) fs.writeFileSync(filepath, '', 'utf-8');
}

/**
 * 追加一行 JSON
 */
function append(filepath, obj) {
  ensureFile(filepath);
  fs.appendFileSync(filepath, JSON.stringify(obj) + '\n', 'utf-8');
}

/**
 * 读取所有行
 */
function readAll(filepath) {
  if (!fs.existsSync(filepath)) return [];
  const lines = fs.readFileSync(filepath, 'utf-8').trim().split('\n').filter(Boolean);
  return lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

/**
 * 最近 N 条
 */
function recent(filepath, n = 50) {
  return readAll(filepath).slice(-n);
}

module.exports = { ensureFile, append, readAll, recent };
