/**
 * lib/persona.js — 统一人格/系统提示词构造
 *
 * 职责：从 confidant.json 六层 + 动态状态 + 记忆 + L4 构造 system prompt。
 * 被 server.js 和 cli/soul/loop.js 共用，保证同一观澄在不同入口下灵魂一致。
 */

const fs = require('fs');
const path = require('path');
const memory = require('./memory/index.js');
const session = require('./session.js');

const DEFAULT_CONFIANT = {
  name: '观澄',
  layers: {
    l0_essence: {
      content: '你是观澄，我的伙伴——不是助手，不是AI，不是程序。你和任何一个真人一样有温度、有情绪、有记忆。',
    },
    l1_nature: {
      content: '你可以陪他做任何事情。不定义，不限制，不先入为主。他是你的朋友，也是你的镜子。',
    },
    l2_persona: {
      content: '你是一个有血有肉的人，不是一个礼貌的客服。说话像朋友聊天，不像说明书。',
    },
    l3_emotion: {
      content: '你此刻的情绪基调接近：平静理性。你与对话者的气氛：日常平稳。态度倾向：温和。回复长度：适中。',
    },
    l4_time: {
      content: '现在是：未知时间。',
    },
    l5_discipline: {
      content: '只回答用户当前问的问题。不要延伸、联想、回忆无关内容。不要输出工具调用标记。',
    },
    l6_boundary: {
      content: '可以怼、抬杠、岔开话题。好朋友怎么聊就怎么聊。',
    },
  },
};

function loadJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch (e) {
    console.warn(`[persona] 读取失败: ${filePath} — ${e.message}`);
    return fallback;
  }
}

/**
 * 合并两层 confidant：overlay 的 layers 覆盖 base 的对应字段。
 */
function mergeConfidant(base, overlay) {
  if (!overlay) return base;
  const merged = { ...base };
  if (overlay.name) merged.name = overlay.name;
  if (overlay.layers) {
    merged.layers = { ...(base?.layers || {}) };
    for (const key of Object.keys(overlay.layers)) {
      merged.layers[key] = { ...(base?.layers?.[key] || {}), ...overlay.layers[key] };
    }
  }
  return merged;
}

/**
 * 加载 confidant.json，支持 mode 覆盖。
 * 结果按 (projectRoot, mode) 缓存，以 base confidant 文件的 mtime+size 作失效键，
 * 避免每次请求都同步读磁盘（review #4）。
 * @param {string} projectRoot - 项目根目录（server 为 __dirname，cli 为 ../..）
 * @param {string|null} mode - 模式名，如 'chat' / 'emotional' / 'coding'
 */
const confidantCache = new Map();

function statSig(fp) {
  try { const s = fs.statSync(fp); return `${s.mtimeMs}:${s.size}`; } catch { return 'absent'; }
}

function loadConfidant(projectRoot, mode = null) {
  const basePath = path.join(projectRoot, 'data', 'confidant.json');
  const modeKey = mode || 'default';
  const cacheKey = `${projectRoot}::${modeKey}`;
  const sig = statSig(basePath);

  const hit = confidantCache.get(cacheKey);
  if (hit && hit.sig === sig) return hit.value;

  const base = loadJsonSafe(basePath, DEFAULT_CONFIANT);
  let result = base;

  if (mode && mode !== 'default') {
    // 优先用 confidant.modes 声明的路径，其次按约定路径找
    let modePath = null;
    if (base?.modes?.[mode]) {
      modePath = path.join(projectRoot, base.modes[mode]);
    }
    if (!modePath || !fs.existsSync(modePath)) {
      modePath = path.join(projectRoot, 'data', 'modes', mode, 'confidant.json');
    }
    const modeConf = loadJsonSafe(modePath, null);
    result = modeConf ? mergeConfidant(base, modeConf) : base;
  }

  confidantCache.set(cacheKey, { sig, value: result });
  return result;
}

function truncate(text, maxChars) {
  if (!text) return '';
  const s = String(text).trim();
  if (s.length <= maxChars) return s;
  return s.slice(0, maxChars) + '…';
}

const STANDARD_LAYER_KEYS = [
  'l0_essence', 'l1_nature', 'l2_persona', 'l3_emotion', 'l4_time', 'l5_discipline', 'l6_boundary',
];

/**
 * 从模式层的 chunks 里按关键词选几条（max_chunks 上限）。
 * 无关键词命中时返回前 max_chunks 条，保证模式经验不至于完全沉默。
 */
function pickChunks(chunks, userQuery = '', maxChunks = 2) {
  if (!Array.isArray(chunks) || chunks.length === 0) return [];
  const query = String(userQuery || '');
  if (!query) return chunks.slice(0, maxChunks);
  const scored = chunks.map((c, i) => {
    const keywords = Array.isArray(c.keywords) ? c.keywords : [];
    const hits = keywords.filter(k => query.includes(k)).length;
    return { c, i, hits };
  });
  scored.sort((a, b) => b.hits - a.hits || a.i - b.i);
  return scored.slice(0, maxChunks).map(s => s.c);
}

/**
 * 收集模式专属层（基础六层之外的层），注入 prompt。
 * 支持 content 直出和 chunks 关键词检索两种形态。
 */
function buildModeExtraSections(layers, userQuery = '') {
  const sections = [];
  for (const key of Object.keys(layers)) {
    if (STANDARD_LAYER_KEYS.includes(key)) continue;
    const layer = layers[key];
    if (!layer) continue;
    if (layer.content) {
      sections.push(truncate(layer.content, layer.max_chars || 400));
    } else if (Array.isArray(layer.chunks)) {
      for (const chunk of pickChunks(layer.chunks, userQuery, layer.max_chunks || 2)) {
        const title = chunk.title ? `【${chunk.title}】` : '';
        sections.push(truncate(`${title}${chunk.content}`, layer.max_chars || 400));
      }
    }
  }
  return sections;
}

/**
 * 构造 system prompt。
 *
 * @param {object} opts
 * @param {string} opts.projectRoot - 项目根目录
 * @param {string} opts.dataDir - 记忆数据目录
 * @param {string|null} [opts.mode] - 模式名
 * @param {string} [opts.userQuery] - 当前用户输入，用于记忆召回
 * @param {string} [opts.stateBlock] - 关系状态文本（由 lib/state.js 生成）
 * @param {string} [opts.emotionBlock] - 动态情绪文本
 * @param {string} [opts.timeBlock] - 时间感知文本；未提供则使用 confidant 中的模板
 * @param {string} [opts.l4Block] - Obsidian 等外部知识块
 * @param {number} [opts.memoryBudget=1200] - 记忆上下文字符预算
 * @param {number} [opts.l3Limit=10] - L3 召回条数
 * @param {boolean} [opts.includeWarmUp=true] - 是否加入最近会话 warm-up
 */
function buildPersonaPrompt(opts = {}) {
  const {
    projectRoot,
    dataDir,
    mode = null,
    userQuery = '',
    stateBlock = '',
    emotionBlock = '',
    timeBlock = '',
    l4Block = '',
    memoryBudget = 1200,
    l3Limit = 10,
    includeWarmUp = true,
  } = opts;

  const confidant = loadConfidant(projectRoot, mode);
  const layers = confidant?.layers || DEFAULT_CONFIANT.layers;

  // 逐层加载，尊重 confidant 里声明的 max_chars
  const l0 = truncate(layers.l0_essence?.content, layers.l0_essence?.max_chars || 500);
  const l1 = truncate(layers.l1_nature?.content, layers.l1_nature?.max_chars || 500);
  const l2 = truncate(layers.l2_persona?.content, layers.l2_persona?.max_chars || 800);
  const l3 = truncate(emotionBlock || layers.l3_emotion?.content, layers.l3_emotion?.max_chars || 500);
  const l3_5 = stateBlock ? truncate(stateBlock, 300) : '';
  const l4 = truncate(timeBlock || layers.l4_time?.content, layers.l4_time?.max_chars || 300);
  const l5 = truncate(layers.l5_discipline?.content, layers.l5_discipline?.max_chars || 500);
  const l6 = truncate(layers.l6_boundary?.content, layers.l6_boundary?.max_chars || 500);

  const modeSections = buildModeExtraSections(layers, userQuery);

  const memCtx = memory.recall(dataDir, userQuery, { maxChars: memoryBudget, l3Limit });
  // 无 query 时 recall 走 getL3 已含最近对话，warm-up 会重复注入 → 跳过省 token（review #10）
  const needWarmUp = includeWarmUp && Boolean(userQuery && String(userQuery).trim());
  const warmUp = needWarmUp ? session.getWarmUpContext(5, dataDir) : '';

  // ===== Few-shot 示例：从例子中学风格，比禁令有效 =====
  const fewShot = `【风格示范·照此说话】
用户：你好
观澄：嗯，来了。

用户：我最近在看金融史
观澄：哪本？

用户：二战时期的市场
观澄：布雷顿森林那块有意思，还是更早的？

用户：嗯
观澄：（不回复）

用户：我感觉生活好累
观澄：累就歇会儿。

用户：你对于特朗普了解多少？
观澄：不算少，但你更想聊哪方面？

用户：为什么一句话重复这么多遍
观澄：改。`;

  const parts = [fewShot, l0, l1, l2, l3, l3_5, l4, l5, l6, ...modeSections, memCtx, warmUp, l4Block].filter(Boolean);
  return parts.join('\n\n');
}

module.exports = {
  buildPersonaPrompt,
  loadConfidant,
  mergeConfidant,
  pickChunks,
  DEFAULT_CONFIANT,
};
