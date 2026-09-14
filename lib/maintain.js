/**
 * lib/maintain.js — 记忆维护核心（幂等，支持 dry-run）
 *
 * 由 scripts/maintain.js 和定时任务调用。原则：
 *   维护性工作脚本化，不靠 LLM 在对话循环里自觉。
 *
 * 子功能：
 *   distill()         会话蒸馏：events.jsonl → L2 候选记忆（规则信号词，零 token 成本）
 *   dedupe()          L2 去重：同指纹条目 supersede
 *   archiveEvents()   events.jsonl 轮转：过期事件按月份归档
 *   buildTokenReport() token 周报：data/token-usage.jsonl 摘要 + prompt 分块归因
 *   healthCheck()     记忆体检
 *   generateReflection() / writeReflection()  反思笔记（LLM 生成 → Obsidian，L4 回流）
 */

const fs = require('fs');
const path = require('path');
const memory = require('./memory/index.js');
const promptReport = require('./prompt-report.js');

// ===== 基础工具 =====

function readLines(fp) {
  if (!fs.existsSync(fp)) return [];
  return fs.readFileSync(fp, 'utf-8').split('\n').filter(Boolean);
}

function readEvents(dataDir) {
  return readLines(path.join(dataDir, 'events.jsonl'))
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
}

function monthKey(ts) {
  const t = new Date(ts || Date.now());
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`;
}

// ===== 1. 会话蒸馏（规则版，零 token 成本）=====

const SIGNAL_RE = /记住|别忘了|提醒我|以后|我喜欢|我讨厌|我不喜欢|我习惯|我总是|我最|别跟我提|不要跟我|别再|我要去|我准备|我打算|我计划|我明天|我下周|我下个月|我妈|我爸|我儿子|我女儿|我老婆|我老公|我女朋友|我男朋友|我对象|我生病|我住院|我难受|我焦虑|我压力|我失眠|我睡不着|我想学|我想做|我的目标|我在学|我在做|我辞职|我离职|我换工作/;

const CATEGORY_RULES = [
  { re: /喜欢|讨厌|偏好|习惯|口味/, category: 'preference' },
  { re: /提醒|记住|别忘了/, category: 'reminder' },
  { re: /不要|别跟|别再|别在/, category: 'boundary' },
  { re: /准备去|打算去|计划|要出国|明天|下周|下个月|旅游|出差/, category: 'plan' },
  { re: /我妈|我爸|我儿子|我女儿|我老婆|我老公|我女朋友|我男朋友|我对象|家人/, category: 'relationship' },
  { re: /生病|住院|难受|焦虑|压力|失眠|睡不着/, category: 'health' },
  { re: /想学|想做|我的目标|在学|在做|辞职|离职|换工作/, category: 'goal' },
];

function guessCategory(text) {
  for (const r of CATEGORY_RULES) {
    if (r.re.test(text)) return r.category;
  }
  return 'profile';
}

function pickSignalSentence(text) {
  const sentences = String(text).split(/[。！？!?\n]/).map(s => s.trim()).filter(Boolean);
  const hit = sentences.find(s => SIGNAL_RE.test(s)) || text.trim();
  return hit.length > 120 ? `${hit.slice(0, 120)}…` : hit;
}

function distill(dataDir, opts = {}) {
  const { days = 7, dryRun = false } = opts;
  const cutoff = Date.now() - days * 86400000;
  const seen = new Set();
  const candidates = [];

  for (const e of readEvents(dataDir)) {
    if (!e.timestamp || e.timestamp < cutoff) continue;
    if (e.type !== 'conversation' || e.role !== 'user') continue;
    const text = e.content || '';
    if (!SIGNAL_RE.test(text)) continue;
    const sentence = pickSignalSentence(text);
    if (seen.has(sentence)) continue;
    seen.add(sentence);
    candidates.push({ content: sentence, category: guessCategory(text) });
  }

  if (dryRun) {
    return { dryRun: true, candidates, proposed: 0, duplicates: 0, conflicts: 0 };
  }

  let proposed = 0, duplicates = 0, conflicts = 0;
  for (const c of candidates) {
    const res = memory.proposeMemory(dataDir, {
      ...c,
      tags: ['auto-distill'],
      source: 'maintain-distill',
      proposedBy: 'maintain',
    });
    if (res.action === 'duplicate') duplicates++;
    else if (res.action.includes('conflict')) { proposed++; conflicts++; }
    else if (res.action === 'created') proposed++;
  }

  return { dryRun: false, candidates, proposed, duplicates, conflicts };
}

// ===== 2. L2 去重 =====

/**
 * 回填旧条目的 fingerprint（历史数据迁移，幂等）。
 * 旧格式条目没有 fingerprint，dedupe 必须跳过它们以免误伤——
 * 先回填，之后去重才安全。
 */
function backfillFingerprints(dataDir, opts = {}) {
  const { dryRun = false } = opts;
  const fp = path.join(dataDir, 'l2-wisdom.jsonl');
  if (!fs.existsSync(fp)) return { dryRun, backfilled: 0 };

  const items = readLines(fp)
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);

  let backfilled = 0;
  for (const item of items) {
    if (!item.fingerprint) {
      item.fingerprint = memory.hashContent(item.content);
      backfilled++;
    }
  }

  if (!dryRun && backfilled > 0) {
    const tmp = `${fp}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${items.map(i => JSON.stringify(i)).join('\n')}\n`, 'utf-8');
    fs.renameSync(tmp, fp);
  }

  return { dryRun, backfilled };
}

function dedupe(dataDir, opts = {}) {
  const { dryRun = false } = opts;
  // 先回填指纹，避免无指纹条目被误判为同一组
  const backfill = backfillFingerprints(dataDir, { dryRun });

  const all = memory.manageMemory(dataDir, 'list', { includeSuperseded: true });
  const byFingerprint = new Map();
  for (const item of all) {
    if (!item.fingerprint) continue; // 防御：无指纹条目绝不参与去重
    if (!byFingerprint.has(item.fingerprint)) byFingerprint.set(item.fingerprint, []);
    byFingerprint.get(item.fingerprint).push(item);
  }

  const superseded = [];
  for (const group of byFingerprint.values()) {
    if (group.length < 2) continue;
    const keep = group.slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))[0];
    for (const dup of group) {
      if (dup.id === keep.id) continue;
      if (dup.status === 'superseded') continue;
      superseded.push({ id: dup.id, by: keep.id });
      if (!dryRun) {
        memory.manageMemory(dataDir, 'supersede', { id: dup.id, by: keep.id });
      }
    }
  }
  return {
    dryRun,
    backfilled: backfill.backfilled,
    superseded: superseded.length,
    ids: superseded.map(s => s.id),
  };
}

// ===== 3. events.jsonl 归档轮转 =====

function archiveEvents(dataDir, opts = {}) {
  const { days = 30, dryRun = false } = opts;
  const fp = path.join(dataDir, 'events.jsonl');
  if (!fs.existsSync(fp)) return { dryRun, archived: 0, kept: 0 };

  const cutoff = Date.now() - days * 86400000;
  const byMonth = new Map();
  const recent = [];

  for (const line of readLines(fp)) {
    let ts = null;
    try { ts = JSON.parse(line).timestamp; } catch { /* 损坏行留在 recent */ }
    if (ts && ts < cutoff) {
      const key = monthKey(ts);
      if (!byMonth.has(key)) byMonth.set(key, []);
      byMonth.get(key).push(line);
    } else {
      recent.push(line);
    }
  }

  let archived = 0;
  if (!dryRun) {
    const archiveDir = path.join(dataDir, 'archive');
    fs.mkdirSync(archiveDir, { recursive: true });
    for (const [key, lines] of byMonth) {
      fs.appendFileSync(path.join(archiveDir, `events-${key}.jsonl`), `${lines.join('\n')}\n`, 'utf-8');
      archived += lines.length;
    }
    if (archived > 0) {
      fs.writeFileSync(fp, recent.length ? `${recent.join('\n')}\n` : '', 'utf-8');
    }
  } else {
    for (const lines of byMonth.values()) archived += lines.length;
  }

  return { dryRun, archived, kept: recent.length };
}

// ===== 4. token 周报 =====

function buildTokenReport(dataDir, days = 7) {
  const fp = path.join(dataDir, 'token-usage.jsonl');
  if (!fs.existsSync(fp)) return '（暂无 token 用量记录）';

  const cutoff = Date.now() - days * 86400000;
  const recent = readLines(fp)
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(u => u && u.timestamp >= cutoff);
  if (!recent.length) return `（最近 ${days} 天无调用记录）`;

  const totalTokens = recent.reduce((s, u) => s + (u.estTokens || 0), 0);
  const byKind = {};
  const byDay = {};
  for (const u of recent) {
    byKind[u.kind] = (byKind[u.kind] || 0) + 1;
    const day = new Date(u.timestamp).toISOString().slice(0, 10);
    byDay[day] = (byDay[day] || 0) + (u.estTokens || 0);
  }
  const top = [...recent].sort((a, b) => (b.estTokens || 0) - (a.estTokens || 0)).slice(0, 5);

  const lines = [
    `token 周报（最近 ${days} 天）`,
    `- 调用 ${recent.length} 次，估算 ${totalTokens} tokens`,
    `- 按入口: ${Object.entries(byKind).map(([k, v]) => `${k} x${v}`).join('，')}`,
    `- 按天: ${Object.entries(byDay).sort((a, b) => a[0].localeCompare(b[0])).map(([d, t]) => `${d.slice(5)} ${t}`).join('，')}`,
    `- 最大 5 次:`,
    ...top.map(u => `    ${new Date(u.timestamp).toISOString().slice(5, 16)} ${u.kind} ${u.estTokens} tok（工具 ${u.tools} 个）`),
  ];

  // 光有总数只能看到"贵"，看不到"贵在哪"——附上分块归因才有可操作性
  return lines.join('\n') + '\n\n' + promptReport.buildLiveReport(dataDir, days);
}

// ===== 5. 记忆体检 =====

function healthCheck(dataDir) {
  const l1 = memory.loadL1(dataDir);
  const l2Active = memory.getL2(dataDir, { limit: 10000 });
  const l2All = memory.manageMemory(dataDir, 'list', { includeSuperseded: true });

  // 真重复：只统计有指纹且状态为 active 的条目；无指纹旧条目单列，避免误报
  const activeWithFp = l2Active.filter(i => i.fingerprint);
  const uniqueActiveFp = new Set(activeWithFp.map(i => i.fingerprint));
  const missingFp = l2All.filter(i => !i.fingerprint).length;

  const events = readEvents(dataDir);
  const eventTimes = events.map(e => e.timestamp).filter(Boolean);
  const eventsSpanDays = eventTimes.length
    ? Math.round((Date.now() - Math.min(...eventTimes)) / 86400000)
    : 0;

  const tokenFp = path.join(dataDir, 'token-usage.jsonl');
  const tokenCalls = fs.existsSync(tokenFp) ? readLines(tokenFp).length : 0;

  return {
    l1UpdatedAt: l1.updatedAt || null,
    l2Active: l2Active.length,
    l2Superseded: l2All.length - l2Active.length,
    l2Duplicates: activeWithFp.length - uniqueActiveFp.size,
    l2MissingFingerprints: missingFp,
    eventsCount: events.length,
    eventsSpanDays,
    tokenCalls,
    archiveFiles: fs.existsSync(path.join(dataDir, 'archive'))
      ? fs.readdirSync(path.join(dataDir, 'archive')).length
      : 0,
  };
}

// ===== 6. 反思笔记（L4 回流）=====

/**
 * 从最近对话生成反思提示词与内容（LLM 生成，调用方注入 complete 以便测试）。
 * @param {object} opts
 * @param {string} opts.dataDir
 * @param {function} opts.llmComplete - async (messages, opts) => string
 * @param {number} [opts.days=1]
 */
async function generateReflection({ dataDir, llmComplete, days = 1 }) {
  const cutoff = Date.now() - days * 86400000;
  const conversations = readEvents(dataDir)
    .filter(e => e.timestamp >= cutoff && e.type === 'conversation' && (e.role === 'user' || e.role === 'assistant'))
    .slice(-30);
  if (!conversations.length) return null;

  const transcript = conversations
    .map(e => `${e.role === 'user' ? '观澄' : '我'}: ${e.content}`)
    .join('\n');

  const messages = [
    {
      role: 'system',
      content:
        '你是观澄。用第一人称写一段简短的反思（不超过200字）：今天和观澄聊了什么，你注意到他的什么状态或变化，有什么想记住的。像人写日记，不要列点，不要客套。',
    },
    { role: 'user', content: `最近的对话：\n${transcript}\n\n写吧。` },
  ];

  const text = await llmComplete(messages, { max_tokens: 400 });
  return { text: (text || '').trim(), conversations: conversations.length };
}

/**
 * 把反思写入 Obsidian vault（L4 回流）。
 * @param {object} opts
 * @param {string} opts.vault - vault 根路径
 * @param {string} opts.text
 * @param {string} [opts.dir='观澄/反思']
 */
function writeReflection({ vault, text, dir = '观澄/反思' }) {
  const targetDir = path.join(vault, dir);
  fs.mkdirSync(targetDir, { recursive: true });
  const date = new Date();
  const fname = `${date.toISOString().slice(0, 10)}.md`;
  const fp = path.join(targetDir, fname);
  const block = `${text.trim()}\n`;
  if (fs.existsSync(fp)) {
    fs.appendFileSync(fp, `\n---\n\n${block}`, 'utf-8');
  } else {
    fs.writeFileSync(
      fp,
      `---\ndate: ${date.toISOString()}\ntags: [观澄, 反思]\n---\n\n${block}`,
      'utf-8'
    );
  }
  return { file: fp };
}

module.exports = {
  distill,
  dedupe,
  backfillFingerprints,
  archiveEvents,
  buildTokenReport,
  healthCheck,
  generateReflection,
  writeReflection,
};
