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
const { estimateTokens } = require('./token-meter.js');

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

/**
 * few-shot 兜底。真身在 data/persona-fewshot.md（数据，不是代码）——
 * 这里只保证文件缺失/读坏时不至于让观澄失去说话示范。
 */
const DEFAULT_FEWSHOT = `【风格示范·照此说话】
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
观澄：不算少，但你更想聊哪方面？`;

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

/**
 * 剥离顶部 YAML front-matter（--- ... ---）。
 * 让数据文件能自带说明/编辑备忘而不把它们送进 prompt。
 */
function stripFrontMatter(text) {
  const s = String(text || '');
  if (!s.startsWith('---')) return s;
  const end = s.indexOf('\n---', 3);
  if (end === -1) return s;
  const nl = s.indexOf('\n', end + 1);
  return nl === -1 ? '' : s.slice(nl + 1);
}

/**
 * 加载 few-shot 风格示范。优先模式专属文件，缺省回落基础文件，再缺省用内置兜底。
 * 与 loadConfidant 同款 mtime+size 失效键，避免每轮同步读盘。
 * @param {string} projectRoot
 * @param {string|null} mode
 */
const fewShotCache = new Map();

function loadFewShot(projectRoot, mode = null) {
  const basePath = path.join(projectRoot, 'data', 'persona-fewshot.md');
  const modePath = mode && mode !== 'default'
    ? path.join(projectRoot, 'data', 'modes', mode, 'persona-fewshot.md')
    : null;
  const filePath = modePath && fs.existsSync(modePath) ? modePath : basePath;
  const sig = statSig(filePath);

  const hit = fewShotCache.get(filePath);
  if (hit && hit.sig === sig) return hit.value;

  let value = '';
  if (sig !== 'absent') {
    try {
      value = stripFrontMatter(fs.readFileSync(filePath, 'utf-8')).trim();
    } catch (e) {
      console.warn(`[persona] few-shot 读取失败: ${filePath} — ${e.message}`);
    }
  }
  if (!value) value = DEFAULT_FEWSHOT;

  fewShotCache.set(filePath, { sig, value });
  return value;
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
 * 返回 [{ key, text }] —— 带上层名是为了埋点能归因到具体是哪个模式块在花钱。
 */
function buildModeExtraSections(layers, userQuery = '') {
  const sections = [];
  for (const key of Object.keys(layers)) {
    if (STANDARD_LAYER_KEYS.includes(key)) continue;
    const layer = layers[key];
    if (!layer) continue;
    if (layer.content) {
      sections.push({ key, text: truncate(layer.content, layer.max_chars || 400) });
    } else if (Array.isArray(layer.chunks)) {
      for (const chunk of pickChunks(layer.chunks, userQuery, layer.max_chunks || 2)) {
        const title = chunk.title ? `【${chunk.title}】` : '';
        sections.push({ key, text: truncate(`${title}${chunk.content}`, layer.max_chars || 400) });
      }
    }
  }
  return sections;
}

/** 埋点块的人话名字。未知 key 原样显示，别让新块在报表里变成一串代号。 */
const BLOCK_LABELS = {
  fewShot: '风格示范(few-shot)',
  l0: 'L0 本质',
  l1: 'L1 天性',
  l2: 'L2 人格',
  l3: 'L3 情绪',
  l3_5: 'L3.5 关系账本',
  l4: 'L4 时间感',
  l5: 'L5 纪律',
  l6: 'L6 边界',
  memCtx: '记忆召回',
  memoryUsageHint: '记忆用法提示',
  warmUp: '会话 warm-up',
  reviewBlock: '记忆复核',
  l4Block: '外部知识(L4)',
  focusHint: '焦点提示',
  voiceMode: '语音模式后缀',
  handsHint: '工具清单提示',
  skillHint: '技能树',
};

/**
 * 把 [key, text] 对整理成埋点块（字符数 + token 估算），空块剔除。
 * 导出给调用方用：prompt 之外的附加块（focusHint / voiceMode / handsHint）
 * 只有并进同一份埋点，总账才对得上。
 */
function summarizeBlocks(pairs) {
  return (pairs || [])
    .filter(([, text]) => text)
    .map(([key, text]) => {
      const s = String(text);
      return { key, label: BLOCK_LABELS[key] || key, chars: s.length, estTokens: estimateTokens(s) };
    });
}

/**
 * 构造 system prompt（带逐块埋点）。
 *
 * 返回 { prompt, blocks, totalChars, estTokens }。
 * blocks 让"每轮发给模型的这坨字到底贵在哪"可归因——只有总数字时，
 * 你没法判断该砍哪一块，也就无从谈瘦身。
 *
 * @param {object} opts - 同 buildPersonaPrompt
 * @returns {{prompt: string, blocks: Array<{key:string,label:string,chars:number,estTokens:number}>, totalChars: number, estTokens: number}}
 */
function buildPersonaPromptDetailed(opts = {}) {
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
    reviewBlock = '',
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

  // 记忆与 warm-up 改由 ContextBuilder 装配后注入（V7.1.5 P3）：persona 退回纯人格材料，
  // 不再自己读取记忆——"上下文从哪来、花了多少预算"只有一个地方说了算。
  // 外部未传时回退内部调用，保证 CLI 等直接调用方的行为不变。
  const memCtx = opts.memCtx !== undefined
    ? opts.memCtx
    : memory.recall(dataDir, userQuery, { maxChars: memoryBudget, l3Limit });
  // 无 query 时 recall 走 getL3 已含最近对话，warm-up 会重复注入 → 跳过省 token（review #10）
  const needWarmUp = includeWarmUp && Boolean(userQuery && String(userQuery).trim());
  const warmUp = opts.warmUp !== undefined
    ? opts.warmUp
    : (needWarmUp ? session.getWarmUpContext(5, dataDir) : '');

  // ===== Few-shot 示例：从例子中学风格，比禁令有效 =====
  // 内容在 data/persona-fewshot.md（可被 data/modes/<mode>/persona-fewshot.md 覆盖）
  const fewShot = loadFewShot(projectRoot, mode);

  // 记忆用法约束：自然提及，别机械复述；带 ⚠️ 的先确认再当真（峰会：主动触发 + 时效复核）
  const memoryUsageHint = memCtx
    ? '【记忆用法】上面的旧记忆可以自然提起，像老朋友聊天那样，但别说"我记得你说过"。带 ⚠️ 标记的记忆先确认现在是否还成立，别直接当真。'
    : '';

  // 顺序即语义：越靠前越"根"，越靠后越"当下"
  const pairs = [
    ['fewShot', fewShot],
    ['l0', l0], ['l1', l1], ['l2', l2], ['l3', l3], ['l3_5', l3_5],
    ['l4', l4], ['l5', l5], ['l6', l6],
    ...modeSections.map(s => [`mode:${s.key}`, s.text]),
    ['memCtx', memCtx], ['memoryUsageHint', memoryUsageHint],
    ['warmUp', warmUp], ['reviewBlock', reviewBlock], ['l4Block', l4Block],
  ].filter(([, text]) => text);

  const prompt = pairs.map(([, text]) => text).join('\n\n');
  const blocks = summarizeBlocks(pairs);
  return {
    prompt,
    blocks,
    totalChars: prompt.length,
    estTokens: estimateTokens(prompt),
  };
}

/**
 * 构造 system prompt（字符串，保持既有调用方不变）。
 * 需要分块明细时用 buildPersonaPromptDetailed。
 */
function buildPersonaPrompt(opts = {}) {
  return buildPersonaPromptDetailed(opts).prompt;
}

module.exports = {
  buildPersonaPrompt,
  buildPersonaPromptDetailed,
  summarizeBlocks,
  loadFewShot,
  loadConfidant,
  mergeConfidant,
  pickChunks,
  stripFrontMatter,
  DEFAULT_CONFIANT,
  DEFAULT_FEWSHOT,
  BLOCK_LABELS,
};
