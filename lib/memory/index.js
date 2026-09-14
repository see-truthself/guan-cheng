/**
 * lib/memory/index.js — 三层记忆读写（CLI + Web 共用）
 *
 * 数据所有权：
 *   权威数据：l1-profile.json（画像）、l2-wisdom.jsonl（经验）、events.jsonl（事件）
 *   派生数据：l3-history.jsonl（V7.1.5 起冻结为遗留只读回退，不再双写）、_derived/（索引，可删除可重建）
 *
 * 五个核心接口：
 *   recordTurn()      — 只追加原始事件到 events.jsonl
 *   recall()          — 按预算召回相关记忆
 *   proposeMemory()   — 提出候选记忆，去重/冲突检查后入库
 *   manageMemory()    — 查看、修改、遗忘、确认、取代
 *   rebuildIndex()    — 重建派生索引（预留）
 *
 * 兼容层：loadL1/saveL1/addL2/getL2/addL3/getL3/buildMemoryContext 仍可用，
 * 但内部走新接口，新代码请直接用五个核心接口。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_MEMORY_ENTRY_CHARS = 120;
const UNSAFE_PATTERNS = [
  /system\s*prompt/i,
  /ignore (all )?(previous|above) (instructions|rules)/i,
  /忽略(以上|之前|前面).{0,12}(规则|指令|提示词)/,
  /系统提示词/,
  /开发者(消息|指令)/,
  /�/,  // UTF-8 解码失败的替换字符，防止乱码污染记忆
];

function sanitizeMemoryEntry(entry) {
  if (typeof entry !== 'string') {
    throw new TypeError('memory entry is required');
  }

  const cleaned = entry.replace(/\\[rn]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_MEMORY_ENTRY_CHARS);
  if (!cleaned) {
    throw new TypeError('memory entry is required');
  }
  if (UNSAFE_PATTERNS.some(pattern => pattern.test(cleaned))) {
    throw new TypeError('unsafe memory entry');
  }

  return cleaned;
}

const L1_FILE = 'l1-profile.json';
const L2_FILE = 'l2-wisdom.jsonl';
const L3_FILE = 'l3-history.jsonl';
const EVENTS_FILE = 'events.jsonl';
const DERIVED_DIR = '_derived';

const DEFAULT_BUDGET_CHARS = 1200;
const L1_BUDGET_CHARS = 300;
const L2_BUDGET_CHARS = 300;
const MAX_L2_ITEMS = 1000;

// ===== 重要性信号检测 =====
const IMPORTANCE_MARKERS = [
  '记住', '记下来', '别忘了', '很重要', '非常重要', '切记', '务必',
  '这个很关键', 'mark', 'remember', 'important', 'note this',
];

/**
 * 从文本检测重要性信号，返回重要性分数（0-100）。
 * 多信号叠加：显式标记 + 情绪强度 + 行动关联。
 * @param {string} text
 * @param {object} [opts]
 * @param {boolean} [opts.isEmotional] 文本伴随强情绪
 * @param {boolean} [opts.isActionable] 文本导致行动/决策
 * @returns {number}
 */
function detectImportance(text, opts = {}) {
  if (!text || typeof text !== 'string') return 50; // 默认

  let score = 50;
  const lower = text.toLowerCase();

  // ① 显式标记：不低于 85（峰会：显式存储质量最高 → 无条件入库）
  const hasExplicit = IMPORTANCE_MARKERS.some(m => lower.includes(m));
  if (hasExplicit) score = Math.max(score + 30, 85);

  // ② 情绪强度：伴随强情绪 → +15
  if (opts.isEmotional) score += 15;

  // ③ 行动关联：导致行动/决策 → +20
  if (opts.isActionable) score += 20;

  return Math.min(score, 100);
}

// L2 来源分类
const L2_SOURCES = Object.freeze(['life', 'project', 'reading', 'social', 'mistake', 'agent']);

// 否定词：proposeMemory 冲突检测 + findConflicts 共用
const NEGATION_WORDS = ['不', '没有', '不再', '别', '禁止', '取消'];

// ===== 基础工具 =====

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeAtomic(filePath, content) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, filePath);
}

function readJsonLines(filePath) {
  if (!fs.existsSync(filePath)) return [];
  return fs.readFileSync(filePath, 'utf-8').trim().split('\n').filter(Boolean).map(line => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function appendJsonLine(filePath, item) {
  ensureDir(path.dirname(filePath));
  fs.appendFileSync(filePath, JSON.stringify(item) + '\n', 'utf-8');
}

// ── 异步孪生（Web 主链/postRound 用，不阻塞事件循环；同步版保留给 CLI/dreaming/maintain）──
const fsp = fs.promises;

async function appendJsonLineAsync(filePath, item) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await fsp.appendFile(filePath, JSON.stringify(item) + '\n', 'utf-8');
}

function hashContent(text) {
  return crypto.createHash('sha256').update(String(text || '').trim().toLowerCase()).digest('hex');
}

function normalizeText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

// ===== L1: 用户画像 =====

function loadL1(dataDir) {
  const fp = path.join(dataDir, L1_FILE);
  try {
    if (fs.existsSync(fp)) return JSON.parse(fs.readFileSync(fp, 'utf-8'));
  } catch {}
  return { name: '观澄', basics: '', preferences: [], goals: [], updatedAt: Date.now() };
}

function saveL1(dataDir, profile) {
  profile.updatedAt = Date.now();
  ensureDir(path.join(dataDir, path.dirname(L1_FILE)));
  fs.writeFileSync(path.join(dataDir, L1_FILE), JSON.stringify(profile, null, 2), 'utf-8');
}

// ===== L2: 经验/教训/智慧 =====

function getL2(dataDir, opts = {}) {
  const { category, tag, limit = 20, includeSuperseded = false } = opts;
  const fp = path.join(dataDir, L2_FILE);
  let items = readJsonLines(fp);
  if (!includeSuperseded) {
    items = items.filter(i => !i.status || i.status === 'active');
  }
  if (category) items = items.filter(i => i.category === category);
  if (tag) items = items.filter(i => i.tags && i.tags.includes(tag));
  return items.slice(-limit);
}

function writeAllL2(dataDir, items) {
  writeAtomic(path.join(dataDir, L2_FILE), items.map(i => JSON.stringify(i)).join('\n') + '\n');
}

// ===== 单一事实源：events.jsonl =====

/**
 * 只追加原始事件。这是所有运行期记忆的源头。
 * @param {string} dataDir
 * @param {object} event - { type, role?, content?, tool?, input?, meta? }
 */
function recordTurn(dataDir, event) {
  const item = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    ...event,
  };
  appendJsonLine(path.join(dataDir, EVENTS_FILE), item);
  return item;
}

async function recordTurnAsync(dataDir, event) {
  const item = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    ...event,
  };
  await appendJsonLineAsync(path.join(dataDir, EVENTS_FILE), item);
  return item;
}

function getEvents(dataDir, opts = {}) {
  const { type, limit = 100 } = opts;
  // 走增量索引缓存（见 getIndexedEvents）；剥掉 _tokens 后与直接读文件行为一致
  const items = getIndexedEvents(dataDir).map(({ _tokens, ...rest }) => rest);
  const filtered = type ? items.filter(i => i.type === type) : items;
  return filtered.slice(-limit);
}

// ===== Dreaming 候选筛选（Light 筛选 + Rem 主题频次） =====

// 高频停用 bigram：太常见的搭配不算"主题"
const STOP_BIGRAMS = new Set([
  '我们', '这个', '什么', '怎么', '一个', '就是', '可以', '没有', '不是', '现在',
  '今天', '知道', '觉得', '但是', '还是', '真的', '自己', '因为', '所以', '如果',
]);

function bigrams(text) {
  const chinese = String(text || '').match(/[一-鿿]+/g) || [];
  const out = [];
  for (const s of chinese) {
    for (let i = 0; i < s.length - 1; i++) {
      const bg = s.slice(i, i + 2);
      if (!STOP_BIGRAMS.has(bg)) out.push(bg);
    }
  }
  return out;
}

/**
 * Light 筛选 + Rem 频次统计：从近期对话挑出值得做梦提炼的候选。
 * 规则：显式标记无条件入围；其余需承载 ≥2 次出现的主题（OpenClaw minRecallCount 类比）。
 * 排除指纹已在 L2 的条目。
 * @param {string} dataDir
 * @param {object} [opts] - { sinceDays, limit, excludeIds }
 * @returns {{ candidates: Array, themeHits: number }}
 */
function dreamCandidates(dataDir, opts = {}) {
  const { sinceDays = 3, limit = 30, excludeIds = [] } = opts;
  const since = Date.now() - sinceDays * 86400000;
  const excluded = new Set(excludeIds);

  const events = getEvents(dataDir, { type: 'conversation', limit: 500 })
    .filter(e => (e.timestamp || 0) >= since && e.role === 'user' && !excluded.has(e.id));

  // Rem：全量近期用户消息的 bigram 词频（主题在对话里反复出现）
  const themeCount = new Map();
  for (const e of events) {
    for (const bg of bigrams(e.content)) {
      themeCount.set(bg, (themeCount.get(bg) || 0) + 1);
    }
  }

  const existingFps = new Set(getL2(dataDir, { limit: MAX_L2_ITEMS }).map(i => i.fingerprint));

  const candidates = [];
  for (const e of events) {
    const content = String(e.content || '').trim();
    if (content.length < 8) continue;
    if (existingFps.has(hashContent(content))) continue;

    const explicit = IMPORTANCE_MARKERS.some(m => content.toLowerCase().includes(m));
    const recurring = bigrams(content).some(bg => (themeCount.get(bg) || 0) >= 2);

    if (!explicit && !recurring) continue;

    candidates.push({
      id: e.id,
      content,
      explicit,
      recurring,
      importance: detectImportance(content),
    });
    if (candidates.length >= limit) break;
  }

  return {
    candidates,
    themeHits: [...themeCount.values()].filter(n => n >= 2).length,
  };
}

// ===== L3: 对话历史（派生自 events） =====

/**
 * 兼容旧接口：只写 events.jsonl（事实源）。
 * V7.1.5 起停掉 l3-history.jsonl 双写（迁移期结束，文件冻结为遗留，
 * getL3 保留读回退）；新代码请直接用 recordTurn()。
 */
function addL3(dataDir, role, content, meta = {}) {
  let safeContent;
  try {
    safeContent = sanitizeMemoryEntry(content);
  } catch (e) {
    console.error('L3 清洗失败，跳过写入:', e.message);
    return null;
  }

  return recordTurn(dataDir, {
    type: 'conversation',
    role,
    content: safeContent,
    ...meta,
  });
}

/** addL3 的异步孪生（V7.1.5 起只写 events，不再双写 l3-history） */
async function addL3Async(dataDir, role, content, meta = {}) {
  let safeContent;
  try {
    safeContent = sanitizeMemoryEntry(content);
  } catch (e) {
    console.error('L3 清洗失败，跳过写入:', e.message);
    return null;
  }

  return recordTurnAsync(dataDir, {
    type: 'conversation',
    role,
    content: safeContent,
    ...meta,
  });
}

/**
 * 从 events.jsonl 读取对话历史；若无 events 文件，回退到旧 l3-history.jsonl。
 */
function getL3(dataDir, limit = 50) {
  const eventsFp = path.join(dataDir, EVENTS_FILE);
  if (fs.existsSync(eventsFp)) {
    return getEvents(dataDir, { type: 'conversation', limit });
  }
  // 迁移期 fallback
  const legacyFp = path.join(dataDir, L3_FILE);
  if (!fs.existsSync(legacyFp)) return [];
  return readJsonLines(legacyFp).slice(-limit);
}

// ===== mentionCount 频率更新 =====

/**
 * 批量更新 L2 条目的 mentionCount。
 * 同步写回 l2-wisdom.jsonl。高频条目（mentionCount ≥ 5）自动提升 importance。
 *
 * V7.1.5 起只在「用户真实再提及 / 显式确认」时调用——
 * recall 把记忆注入 prompt 不再计数（注入 ≠ 用户确认，否则会自增强：
 * 常被塞 prompt 的记忆越来越"重要"，但不代表用户真的再次提起它）。
 */
function bumpMentionCounts(dataDir, ids) {
  if (!ids || ids.length === 0) return;
  const fp = path.join(dataDir, L2_FILE);
  if (!fs.existsSync(fp)) return;

  const idSet = new Set(ids);
  const all = readJsonLines(fp);
  let changed = false;

  for (const item of all) {
    if (idSet.has(item.id)) {
      item.mentionCount = (item.mentionCount || 0) + 1;
      // 高频条目 importance 提升：每 5 次提及 +10，上限 95
      if (item.mentionCount % 5 === 0 && (item.importance || 50) < 95) {
        item.importance = Math.min((item.importance || 50) + 10, 95);
      }
      changed = true;
    }
  }

  if (changed) writeAllL2(dataDir, all);
}

// ===== BM25 检索（基于 events，半衰期 14 天） =====

// 缓存：events.jsonl 只追加不修改（一行一次 appendFileSync），按文件绝对路径分桶。
// 旧版 mtime+size 失效键在文件每次追加后必然 miss → 每轮全量重读+重分词；
// 现利用只追加性质做增量：命中且文件变大 → 只读新增字节，残行防御见下。
const indexedEventsCache = new Map(); // fp -> { mtime, size, items, tailLine }

function tokenize(text) {
  const tokens = [];
  const chinese = text.match(/[一-鿿]+/g) || [];
  const english = text.match(/[a-zA-Z]+/g) || [];
  tokens.push(...chinese.flatMap(s => s.split('')));
  tokens.push(...english.map(w => w.toLowerCase()));
  return tokens;
}

function parseIndexedLine(line) {
  try {
    const item = JSON.parse(line);
    return {
      ...item,
      _tokens: item.type === 'conversation' ? tokenize(item.content || '') : null,
    };
  } catch { return null; }
}

function getIndexedEvents(dataDir) {
  const fp = path.join(dataDir, EVENTS_FILE);
  let stat;
  try { stat = fs.statSync(fp); } catch {
    indexedEventsCache.delete(fp);
    return [];
  }

  const cache = indexedEventsCache.get(fp);
  if (cache && cache.mtime === stat.mtimeMs && cache.size === stat.size) {
    return cache.items;
  }

  // 增量路径：文件只长大了 → 只读新增字节，不全量重建
  if (cache && stat.size > cache.size) {
    const buf = Buffer.alloc(stat.size - cache.size);
    const fd = fs.openSync(fp, 'r');
    try { fs.readSync(fd, buf, 0, buf.length, cache.size); } finally { fs.closeSync(fd); }
    // 缓存尾残行（上次读时文件未以 \n 结束的理论情形）与新字节拼一起逐行 parse
    const combined = cache.tailLine + buf.toString('utf-8');
    const lines = combined.split('\n');
    const newTail = combined.endsWith('\n') ? '' : lines.pop();
    const newItems = lines.filter(Boolean).map(parseIndexedLine).filter(Boolean);
    const items = [...cache.items, ...newItems];
    indexedEventsCache.set(fp, { mtime: stat.mtimeMs, size: stat.size, items, tailLine: newTail });
    return items;
  }

  // 全量重建：miss，或 size 变小/不变但 mtime 变（maintain 归档重写过）
  const lines = readJsonLines(fp);
  const items = lines.map(item => ({
    ...item,
    _tokens: item.type === 'conversation' ? tokenize(item.content || '') : null,
  }));
  indexedEventsCache.set(fp, { mtime: stat.mtimeMs, size: stat.size, items, tailLine: '' });
  return items;
}

function bm25Search(dataDir, query, limit = 20) {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return [];

  const indexed = getIndexedEvents(dataDir);
  if (indexed.length === 0) return [];

  const now = Date.now();
  const oneDay = 86400000;

  const scored = indexed.map(item => {
    if (item.type !== 'conversation' || !item._tokens) return null;

    let hits = 0;
    for (const qt of queryTokens) {
      if (item._tokens.includes(qt)) hits++;
    }
    if (hits === 0) return null;

    const ageDays = (now - (item.timestamp || 0)) / oneDay;
    const timeScore = Math.exp(-ageDays / 14);
    const score = hits * (1 + timeScore);

    const { _tokens, ...rest } = item;
    return { ...rest, _score: score };
  }).filter(Boolean);

  scored.sort((a, b) => b._score - a._score);
  return scored.slice(0, limit);
}

// ===== 核心接口 1: recall — 按预算召回记忆 =====

function recall(dataDir, query = '', opts = {}) {
  const { maxChars = DEFAULT_BUDGET_CHARS, l3Limit = 20, l2Limit = 10000 } = opts;
  const l1 = loadL1(dataDir);
  // 全量取有效条目再排序切预算（V7.1.5 修复：先 slice(-10) 会把早但重要的记忆挤出候选集，
  // importance 95 的条目可能根本进不了排序环节）
  // l2Limit=0 → 完全跳过经验教训（快路径陪伴闲聊只留画像，见 lib/context-builder.js）
  const l2 = l2Limit === 0 ? [] : getL2(dataDir, { limit: l2Limit });

  const parts = [];
  let usedChars = 0;

  // L1: 硬上限，超长截断
  const l1Text = [
    l1.basics ? `【用户画像】\n${l1.basics}` : '',
    l1.preferences?.length ? `【偏好】${l1.preferences.join('；')}` : '',
    l1.goals?.length ? `【目标】${l1.goals.join('；')}` : '',
  ].filter(Boolean).join('\n');

  if (l1Text) {
    const truncated = l1Text.length > L1_BUDGET_CHARS
      ? l1Text.slice(0, L1_BUDGET_CHARS) + '…'
      : l1Text;
    parts.push(truncated);
    usedChars += Math.min(l1Text.length, L1_BUDGET_CHARS);
  }

  // L2: importance 降序 + 新近度决胜，逐条填充预算
  // （V7.1.5：expiresAt 过期条目不进候选——沉默而非删除，maintain 可归档；
  //   注入 prompt 不再 bump mentionCount，自增强回路拆除，见 bumpMentionCounts 注释）
  if (l2.length) {
    const now = Date.now();
    const sorted = [...l2].sort((a, b) =>
      (b.importance || 50) - (a.importance || 50)
      || (b.verifiedAt || b.createdAt || 0) - (a.verifiedAt || a.createdAt || 0));
    let l2Used = 0;
    const l2Lines = [];
    for (const w of sorted) {
      if (w.expiresAt && w.expiresAt < now) continue;
      // 时效复核：距上次确认 > 30 天 → 附"可能过时"标记（选择性遗忘/准确性≈50% 的落地）
      const freshAt = w.verifiedAt || w.createdAt || 0;
      const ageDays = freshAt ? Math.floor((now - freshAt) / 86400000) : 0;
      const ageTag = ageDays > 30 ? ` ⚠️ ${ageDays}天前，可能过时` : '';
      const line = `[${w.category}] ${w.content}${ageTag}`;
      if (l2Used + line.length > L2_BUDGET_CHARS) break;
      l2Lines.push(line);
      l2Used += line.length;
    }
    if (l2Lines.length) {
      parts.push(`【经验教训】\n${l2Lines.join('\n')}`);
      usedChars += l2Used;
    }
  }

  // L3: 剩余预算
  const l3Budget = Math.max(0, maxChars - usedChars);
  let l3Items = [];
  if (query && query.trim()) {
    l3Items = bm25Search(dataDir, query, l3Limit);
  } else {
    l3Items = getL3(dataDir, l3Limit);
  }

  let l3Used = 0;
  const l3Lines = [];
  for (const item of l3Items) {
    const roleLabel = item.role === 'user' ? '我' : item.role === 'assistant' ? '观澄' : '系统';
    const line = `${roleLabel}: ${item.content}`;
    if (l3Used + line.length > l3Budget) break;
    l3Lines.push(line);
    l3Used += line.length;
  }

  if (l3Lines.length) {
    const label = query ? '【相关记忆】' : '【最近对话】';
    parts.push(`${label}\n${l3Lines.join('\n')}`);
  }

  return parts.join('\n\n');
}

// ===== 核心接口 2: proposeMemory — 写入管线 =====

/**
 * 提出候选记忆，经过去重和简单冲突检测后入库。
 * 不直接把模型结论写成事实，而是走管线。
 */
function proposeMemory(dataDir, candidate) {
  let content;
  try {
    // 日志≠记忆：入 L2 前截断成提炼式文本，不塞原话
    content = sanitizeMemoryEntry(String(candidate.content || '').slice(0, 80));
  } catch (e) {
    return { action: 'rejected', reason: e.message };
  }

  const fingerprint = hashContent(content);
  const existing = getL2(dataDir, { limit: MAX_L2_ITEMS });

  // 去重：完全相同的指纹
  const duplicate = existing.find(e => e.fingerprint === fingerprint);
  if (duplicate) {
    return { action: 'duplicate', existing: duplicate };
  }

  // 简单冲突检测：同 category 下，新内容含否定词且与旧内容互相包含
  const category = candidate.category || 'general';
  const conflicts = existing.filter(e => {
    if (e.category !== category) return false;
    const oldNorm = normalizeText(e.content);
    const newNorm = normalizeText(content);
    if (!oldNorm || !newNorm) return false;
    const hasNegation = NEGATION_WORDS.some(w => newNorm.includes(w));
    return hasNegation && (newNorm.includes(oldNorm) || oldNorm.includes(newNorm));
  });

  // 重要性判定：显式标记 + 情绪 + 行动关联
  const importance = detectImportance(content, {
    isEmotional: candidate.isEmotional || false,
    isActionable: candidate.isActionable || false,
  });

  // 来源分类：只接受合法值，其余归 agent
  const source = L2_SOURCES.includes(candidate.source)
    ? candidate.source
    : 'agent';

  const item = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    fingerprint,
    createdAt: Date.now(),
    verifiedAt: Date.now(),
    source,
    category,
    content,
    tags: candidate.tags || [],
    importance,
    mentionCount: 0,
    status: 'active',
    proposedBy: candidate.proposedBy || 'agent',
    // 可选生命周期：计划/临时偏好类记忆带过期时间，recall 过期即沉默（V7.1.5）
    ...(candidate.expiresAt ? { expiresAt: candidate.expiresAt } : {}),
  };

  appendJsonLine(path.join(dataDir, L2_FILE), item);

  return {
    action: conflicts.length ? 'created-with-conflict' : 'created',
    item,
    conflicts,
  };
}

// ===== 检索后反馈: findConflicts — 用户文本可能否定旧记忆 =====

/**
 * 检测用户当前文本是否否定了某条旧 L2 记忆。
 * 判定：文本含否定词 + 与旧条目 token 重叠 ≥ minOverlap（跨 category）。
 * 命中 → 调用方决定注入复核提示（软）或 supersede（硬，归档可逆）。
 * @param {string} dataDir
 * @param {string} text 用户当前消息
 * @param {object} [opts] - { minOverlap = 4 }
 * @returns {Array} 被否定的 L2 条目
 */
function findConflicts(dataDir, text, opts = {}) {
  const { minOverlap = 4 } = opts;
  const newNorm = normalizeText(text);
  if (!newNorm) return [];
  const hasNegation = NEGATION_WORDS.some(w => newNorm.includes(w));
  if (!hasNegation) return [];

  const newTokens = new Set(tokenize(newNorm));
  const existing = getL2(dataDir, { limit: MAX_L2_ITEMS });

  return existing.filter(e => {
    const oldTokens = tokenize(e.content);
    if (oldTokens.length < 4) return false;
    let hit = 0;
    for (const t of oldTokens) {
      if (newTokens.has(t)) hit++;
      if (hit >= minOverlap) return true;
    }
    return false;
  });
}

// ===== 核心接口 3: manageMemory — 管理记忆 =====

function manageMemory(dataDir, action, opts = {}) {
  const all = getL2(dataDir, { limit: MAX_L2_ITEMS, includeSuperseded: true });

  switch (action) {
    case 'list':
      return all.filter(i => opts.includeSuperseded || i.status !== 'superseded');

    case 'get':
      return all.find(i => i.id === opts.id) || null;

    case 'update': {
      const idx = all.findIndex(i => i.id === opts.id);
      if (idx === -1) return null;
      const updated = { ...all[idx], ...opts.updates, updatedAt: Date.now() };
      all[idx] = updated;
      writeAllL2(dataDir, all);
      return updated;
    }

    case 'forget': {
      const next = all.filter(i => i.id !== opts.id);
      writeAllL2(dataDir, next);
      return { forgotten: all.length - next.length };
    }

    case 'confirm': {
      const idx = all.findIndex(i => i.id === opts.id);
      if (idx === -1) return null;
      all[idx] = { ...all[idx], verifiedAt: Date.now(), status: 'active' };
      writeAllL2(dataDir, all);
      return all[idx];
    }

    case 'supersede': {
      const idx = all.findIndex(i => i.id === opts.id);
      if (idx === -1) return null;
      all[idx] = { ...all[idx], status: 'superseded', supersededBy: opts.by, supersededAt: Date.now() };
      writeAllL2(dataDir, all);
      return all[idx];
    }

    default:
      throw new Error(`unknown memory action: ${action}`);
  }
}

// ===== 核心接口 4: rebuildIndex — 重建派生索引（预留） =====

function rebuildIndex(dataDir) {
  const derivedDir = path.join(dataDir, DERIVED_DIR);
  ensureDir(derivedDir);
  // 当前 BM25 为实时计算，无持久化索引。
  // 未来接入向量索引时，在此重建并写入 _derived/。
  return { rebuilt: false, derivedDir, reason: 'no persistent index yet' };
}

// ===== 兼容层 =====

function addL2(dataDir, entry) {
  const result = proposeMemory(dataDir, entry);
  return result.item || result.existing || null;
}

function buildMemoryContext(dataDir, limit = 10, maxMemoryChars = DEFAULT_BUDGET_CHARS, query = '') {
  return recall(dataDir, query, { maxChars: maxMemoryChars, l3Limit: limit });
}

module.exports = {
  // 记忆条目净化（原 lib/memory-entry.js 合并于此）
  sanitizeMemoryEntry,
  // 核心接口
  recordTurn,
  recordTurnAsync,
  addL3Async,
  recall,
  proposeMemory,
  manageMemory,
  rebuildIndex,
  // 重要性
  detectImportance,
  L2_SOURCES,
  bumpMentionCounts,
  // Dreaming 候选
  dreamCandidates,
  // 检索后反馈
  findConflicts,
  // 指纹（maintain 回填旧条目用）
  hashContent,
  // 兼容层
  loadL1,
  saveL1,
  addL2,
  getL2,
  addL3,
  getL3,
  buildMemoryContext,
};
