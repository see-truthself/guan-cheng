/**
 * lib/dreaming.js — 观澄做梦：后台异步记忆提炼（OpenClaw Dreaming 三步的 Deep 段）
 *
 * 流程：
 *   Light（规则筛选）→ Rem（主题频次）→ 本模块的 Deep（LLM 提炼晋升 L2）
 *
 * 触发：每天一次（evening-review 端点 + 服务启动兜底），失败静默不影响对话。
 * 门槛：候选 ≤30 条、单次 LLM 调用、低温度。
 *
 * 用法：
 *   const dreaming = require('./lib/dreaming.js');
 *   await dreaming.dreamIfDue(dataDir);          // 到期才做梦
 *   await dreaming.dream(dataDir, { force: 1 }); // 手动强制
 */

'use strict';

const fs = require('fs');
const path = require('path');
const memory = require('./memory/index.js');
const { writeBackToVault } = require('./memory/obsidian-sync.js');
const { complete } = require('./llm.js');
const { localDateStr } = require('./utils.js');

const STATE_FILE = path.join('_derived', 'dream-state.json');
const MAX_PROCESSED_IDS = 1500;

function getDreamState(dataDir) {
  const fp = path.join(dataDir, STATE_FILE);
  try {
    if (fs.existsSync(fp)) return JSON.parse(fs.readFileSync(fp, 'utf-8'));
  } catch {}
  return { lastDreamDate: null, processedIds: [] };
}

function saveDreamState(dataDir, state) {
  const fp = path.join(dataDir, STATE_FILE);
  try {
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, JSON.stringify(state, null, 2), 'utf-8');
  } catch (e) {
    console.error('[dream] 状态保存失败:', e.message);
  }
}

function shouldDream(dataDir) {
  return getDreamState(dataDir).lastDreamDate !== localDateStr();
}

/**
 * 从 LLM 输出里抠出 JSON 数组（容忍 markdown 围栏和前后杂音）。
 */
function parseDistilled(text) {
  const s = String(text || '').trim();
  const start = s.indexOf('[');
  const end = s.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return [];
  try {
    const arr = JSON.parse(s.slice(start, end + 1));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/**
 * Deep：把候选池交给 LLM 提炼，逐条走 proposeMemory 入库（复用指纹去重+冲突检测）。
 * @param {string} dataDir
 * @param {object} [opts] - { sinceDays, force, maxCandidates }
 * @returns {{ dreamt: boolean, distilled: number, candidates: number, reason?: string }}
 */
async function dream(dataDir, opts = {}) {
  const state = getDreamState(dataDir);
  if (!opts.force && state.lastDreamDate === localDateStr()) {
    return { dreamt: false, distilled: 0, candidates: 0, reason: 'already-dreamt-today' };
  }

  const { candidates } = memory.dreamCandidates(dataDir, {
    sinceDays: opts.sinceDays || 3,
    limit: opts.maxCandidates || 30,
    excludeIds: state.processedIds,
  });

  let distilled = 0;
  let error = null;

  if (candidates.length > 0) {
    try {
      const list = candidates
        .map((c, i) => `${i + 1}. ${c.content}`)
        .join('\n');

      const system = [
        '你是观澄的记忆提炼器。从候选对话片段中，挑出值得长期记住的——关于主人的事实、偏好、目标、经验教训、重要决定。',
        '标准：低频高质。记忆不等于日志：没价值的日常闲聊不记；重复出现的主题才值得沉淀。',
        '输出 JSON 数组，每项 {"i": 候选序号, "c": "提炼后不超过40字的一句话", "t": "分类"}。',
        `分类只能取：${memory.L2_SOURCES.join('/')}（life=生活, project=项目, reading=阅读, social=社交, mistake=教训, agent=其他）。`,
        '没有值得记的就输出 []。不要编造候选里没有的内容，不要照抄原文。',
      ].join('\n');

      const text = await complete(
        [
          { role: 'system', content: system },
          { role: 'user', content: `候选片段：\n${list}` },
        ],
        { temperature: 0.3, max_tokens: 1500 },
      );

      const items = parseDistilled(text);
      for (const item of items) {
        const idx = Number(item.i) - 1;
        const content = String(item.c || '').trim();
        if (!content || content.length < 4 || !candidates[idx]) continue;

        const category = memory.L2_SOURCES.includes(item.t) ? item.t : 'agent';
        const result = memory.proposeMemory(dataDir, {
          content,
          category,
          source: 'agent',
          proposedBy: 'dreaming',
          importance: 70,
        });
        if (result.action === 'created' || result.action === 'created-with-conflict') {
          distilled++;
          console.log(`[梦] 沉淀「${category}」: ${content}`);
        }
      }
      if (distilled === 0) {
        console.log(`[梦] 看了 ${candidates.length} 条候选，没有值得沉淀的`);
      }
    } catch (e) {
      error = e.message;
      console.error('[梦] 提炼失败（明天再试）:', e.message);
    }
  }

  // 只把成功处理的候选标记为已处理；失败不写日期，下个触发点重试
  const processedIds = [...state.processedIds, ...candidates.map(c => c.id)].slice(-MAX_PROCESSED_IDS);
  saveDreamState(dataDir, {
    lastDreamDate: error ? state.lastDreamDate : localDateStr(),
    processedIds,
    lastRun: { date: localDateStr(), candidates: candidates.length, distilled, error },
  });

  // 落笔：新沉淀写回 vault（vault 单一真相源，data/ 是运行时缓存；开关在 obsidian-config.json）
  try {
    const wb = writeBackToVault({ dataDir });
    if (wb.enabled && wb.l2Written?.length) {
      console.log(`[写回] ${wb.l2Written.length} 条 L2 写回 vault`);
    }
  } catch (e) {
    console.error('[写回] 失败:', e.message);
  }

  return {
    dreamt: true,
    distilled,
    candidates: candidates.length,
    error,
  };
}

/**
 * 到期才做梦。供 evening-review 端点和启动兜底调用（不阻塞主流程）。
 */
async function dreamIfDue(dataDir, opts = {}) {
  if (!opts.force && !shouldDream(dataDir)) {
    return { dreamt: false, distilled: 0, candidates: 0, reason: 'already-dreamt-today' };
  }
  return dream(dataDir, opts);
}

module.exports = { dream, dreamIfDue, shouldDream };
