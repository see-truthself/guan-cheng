/**
 * lib/prompt-report.js — system prompt 成本归因报告
 *
 * 职责：把 system prompt 的分块构成渲染成人能读的表。
 * 两个来源：
 *   1) 离线抽查 auditSamples() —— 拿代表性问题当场构造 prompt，看"设计上贵在哪"
 *   2) 真实遥测 buildLiveReport() —— 读 data/prompt-breakdown.jsonl，看"实际上贵在哪"
 *
 * 只读，无副作用；不写遥测（避免审计行为污染统计数据）。
 */

const { readPromptBreakdown, aggregateBreakdown } = require('./token-meter.js');
const { buildPersonaPromptDetailed, BLOCK_LABELS } = require('./persona.js');

// 离线抽查的样本：覆盖"输入长度 / 情绪 / 追问"三种会改变召回与 warm-up 的形态，
// 以及两个真实存在的模式（chat 基础层、oral 覆盖层）。
const DEFAULT_SAMPLES = [
  { label: '一眼即过', query: '嗯', mode: 'chat' },
  { label: '短句闲聊', query: '今天有点累', mode: 'chat' },
  { label: '情绪表达', query: '最近总觉得没劲，干什么都提不起兴趣', mode: 'chat' },
  { label: '带细节的追问', query: '上次说的那个心跳间隔的问题，我又想了想，是不是跟衰减速率绑太紧了', mode: 'chat' },
  { label: '口语模式', query: '我们练一下口语吧', mode: 'oral' },
  { label: '无模式兜底', query: '随便聊聊', mode: null },
];

// ===== 宽度对齐（中文按 2 列算，否则表格会歪）=====

const WIDE_RE = /[\u1100-\u115f\u2e80-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6b\uff00-\uff60\uffe0-\uffe6]/;

function dispWidth(s) {
  let w = 0;
  for (const ch of String(s)) w += WIDE_RE.test(ch) ? 2 : 1;
  return w;
}

function padEndW(s, width) {
  const d = width - dispWidth(s);
  return s + ' '.repeat(Math.max(0, d));
}

function padStartW(s, width) {
  const d = width - dispWidth(s);
  return ' '.repeat(Math.max(0, d)) + s;
}

// ===== 渲染 =====

/**
 * 渲染一张分块表。存在性列（出现率）只在数据里真有该字段时才出——
 * 离线抽查没有这个概念，硬留一列空白的会让人以为数据丢了。
 */
function renderTable(rows, { totalChars, totalTokens } = {}) {
  const showPresence = rows.some(r => r.presence !== undefined);
  const nameW = Math.max(4, ...rows.map(r => dispWidth(r.label)));

  const cols = (chars, tok, pct, presence, name) => {
    const cells = [padStartW(chars, 6), padStartW(tok, 6), padStartW(pct, 7)];
    if (showPresence) cells.push(padStartW(presence, 7));
    cells.push(`  ${name}`);
    return cells.join('   ').trimEnd();
  };

  const header = cols('字符', 'tok', '占比', '出现', padEndW('块', nameW));
  const body = rows.map(r => cols(
    String(r.chars),
    String(r.estTokens),
    `${r.pct.toFixed(1)}%`,
    r.presence === undefined ? '' : `${Math.round(r.presence * 100)}%`,
    padEndW(`[${r.key}] ${r.label}`, nameW)
  ));
  const total = totalChars !== undefined
    ? cols(String(totalChars), String(totalTokens ?? ''), '100.0%', '', '合计')
    : null;

  const width = Math.max(60, dispWidth(header), ...body.map(dispWidth), total ? dispWidth(total) : 0);
  const rule = '-'.repeat(width);
  const out = [header, rule, ...body];
  if (total) {
    out.push(rule, total);
    // 各块之和 ≠ 合计：差值是块间空行。不说清楚的话，读表的人会以为统计漏了字节
    const gap = totalChars - rows.reduce((s, r) => s + r.chars, 0);
    if (gap > 0) out.push(`（合计为实际 prompt 长度，比各行之和多 ${gap} 字符，即块间空行）`);
  }
  return out.join('\n');
}

// ===== 离线抽查 =====

/**
 * 当场构造若干代表性 prompt，返回每份的分块明细。
 * @param {object} opts
 * @param {string} opts.projectRoot
 * @param {string} opts.dataDir
 * @param {Array<{label:string,query:string,mode:string|null}>} [opts.samples]
 */
function auditSamples({ projectRoot, dataDir, samples = DEFAULT_SAMPLES }) {
  return samples.map(s => {
    const detail = buildPersonaPromptDetailed({
      projectRoot,
      dataDir,
      mode: s.mode,
      userQuery: s.query,
      includeWarmUp: true,
    });
    return {
      label: s.label,
      query: s.query,
      mode: s.mode || 'default',
      totalChars: detail.totalChars,
      estTokens: detail.estTokens,
      blocks: detail.blocks.map(b => ({ ...b, pct: detail.totalChars ? (b.chars / detail.totalChars) * 100 : 0 })),
    };
  });
}

/**
 * 渲染离线抽查报告。
 */
function renderAudit(audits) {
  const out = ['=== system prompt 分块构成 · 离线抽查 ==='];
  for (const a of audits) {
    const modeTag = a.mode === 'default' ? '基础层(无模式)' : `mode=${a.mode}`;
    out.push('');
    out.push(`【${a.label}】${modeTag} · query="${a.query.slice(0, 24)}${a.query.length > 24 ? '…' : ''}" · 共 ${a.totalChars} 字符 / ${a.estTokens} tokens`);
    out.push(renderTable(
      a.blocks.map(b => ({
        key: b.key,
        label: b.label || BLOCK_LABELS[b.key] || b.key,
        chars: b.chars,
        estTokens: b.estTokens,
        pct: b.pct,
      })),
      { totalChars: a.totalChars, totalTokens: a.estTokens }
    ));
  }

  // 跨样本均值：单份样本会骗人（比如"嗯"这种没召回到东西的轮次）
  const agg = aggregateBreakdown(audits.map(a => ({ blocks: a.blocks, totalChars: a.totalChars, estTokens: a.estTokens })));
  out.push('');
  out.push('--- 跨样本均值 ---');
  out.push(renderTable(
    agg.rows.map(r => ({ ...r, label: BLOCK_LABELS[r.key] || r.key })),
    { totalChars: agg.avgTotalChars, totalTokens: agg.avgEstTokens }
  ));
  return out.join('\n');
}

// ===== 真实遥测 =====

/**
 * 读 data/prompt-breakdown.jsonl 并渲染成表。
 * @param {string} dataDir
 * @param {number} [days=7] - 只看最近 N 天；<=0 表示不限
 */
function buildLiveReport(dataDir, days = 7) {
  const cutoff = days > 0 ? Date.now() - days * 86400000 : 0;
  const all = readPromptBreakdown(20000, dataDir);
  // 审计脚本自身的写入（source=audit）不算真实流量。
  // 注：audit 脚本现为只读（烟测有守卫）；这行过滤是历史守门——早期迭代曾写入过探针记录
  const records = all.filter(r => r && r.source !== 'audit' && r.timestamp >= cutoff);

  const span = days > 0 ? `最近 ${days} 天` : '全部';
  if (!records.length) {
    return [
      `=== prompt 分块遥测 · ${span} ===`,
      '（暂无真实轮次记录。跑几轮对话后重试；或先看离线抽查：node scripts/prompt-audit.js）',
    ].join('\n');
  }

  const agg = aggregateBreakdown(records);
  const byMode = {};
  for (const r of records) byMode[r.mode] = (byMode[r.mode] || 0) + 1;

  return [
    `=== prompt 分块遥测 · ${span} ===`,
    `样本 ${agg.samples} 轮，均 ${agg.avgTotalChars} 字符 / ${agg.avgEstTokens} tokens`,
    `按模式: ${Object.entries(byMode).map(([k, v]) => `${k} x${v}`).join('，')}`,
    '',
    renderTable(
      agg.rows.map(r => ({ ...r, label: BLOCK_LABELS[r.key] || r.key })),
      { totalChars: agg.avgTotalChars, totalTokens: agg.avgEstTokens }
    ),
  ].join('\n');
}

module.exports = {
  DEFAULT_SAMPLES,
  auditSamples,
  renderAudit,
  buildLiveReport,
  dispWidth,
  padEndW,
  padStartW,
  renderTable,
};
