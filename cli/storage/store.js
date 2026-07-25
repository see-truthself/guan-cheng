/**
 * cli/storage/store.js — 适配层：将 CLI 的 ESM import 委派到共享 CJS 模块
 */

import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const store = require('../../lib/storage/store.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '../data');

export const { append, readAll, recent, ensureFile } = store;
export const CONVERSATION_LOG = path.join(DATA_DIR, 'conversations.jsonl');
export const MEMORY_LOG = path.join(DATA_DIR, 'memories.jsonl');
