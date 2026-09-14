/**
 * services/identity.js — 核心身份加载（薄委托层）
 *
 * 职责：向路由提供无 mode 的 confidant.json 加载。
 * 实现委托给 lib/persona.js，保证与 buildSystemPrompt 共用同一套
 * 加载逻辑、缓存和六层兜底人格（DEFAULT_CONFIANT 全项目只维护一份，
 * 修复了此前两处兜底人格不一致的问题）。
 * 被 server.js 和 routes/misc.js 引用。
 */

const path = require('path');
const { loadConfidant: personaLoadConfidant, DEFAULT_CONFIANT } = require('../lib/persona.js');

const PROJECT_ROOT = path.join(__dirname, '..');

function loadConfidant() {
  return personaLoadConfidant(PROJECT_ROOT, null);
}

module.exports = { loadConfidant, DEFAULT_CONFIANT };
