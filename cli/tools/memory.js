/**
 * cli/tools/memory.js — 适配层：将 CLI 的 ESM import 委派到共享 CJS 模块
 *
 * 三层记忆：
 *   L1 — 用户画像（不变的东西）
 *   L2 — 经验/教训/智慧（从项目中沉淀的）
 *   L3 — 对话历史（后续接向量检索）
 */

import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const memory = require('../../lib/memory/index.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fs = require('fs');

// 默认 CLI 本地数据目录，优先 fallback 到项目根 data/
const CLI_DATA_DIR = path.join(__dirname, '../data');
export function getDataDir() {
  const projectData = path.join(__dirname, '..', '..', 'data');
  return fs.existsSync(projectData) ? projectData : CLI_DATA_DIR;
}
const DATA_DIR = getDataDir();
// L1
export function loadL1() { return memory.loadL1(DATA_DIR); }
export function saveL1(profile) { memory.saveL1(DATA_DIR, profile); }

// L2
export function addL2(entry) { return memory.addL2(DATA_DIR, entry); }
export function getL2(opts) { return memory.getL2(DATA_DIR, opts); }

// L3
export function addL3(role, content, meta) { return memory.addL3(DATA_DIR, role, content, meta); }
export function getL3(limit) { return memory.getL3(DATA_DIR, limit); }

// 记忆摘要
export function buildMemoryContext(limit) { return memory.buildMemoryContext(DATA_DIR, limit); }
