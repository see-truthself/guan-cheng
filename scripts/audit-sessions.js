/**
 * scripts/audit-sessions.js — 分析 session 文件，标记疑似验证消息
 *
 * 用法：node scripts/audit-sessions.js [--date 2026-09-06] [--file]
 *
 * 不删除任何东西，只输出报告。疑似验证的启发式规则：
 *   1. 用户消息包含系统提示词注入标记（方括号包裹的上下文提示）
 *   2. 连续 3 条以上消息用户侧是相同短问句（测试反复敲同一问题）
 *   3. 消息内容与"验证/测试/测试/test/smoke"相关
 *   4. 英文短句碎片（"I'm here to." "Need to improve your"）— 典型的 LLM 调试轮次
 *   5. 单轮对话（只有 1 条 user + 1 条 assistant）且消息极短
 *
 * 输出：
 *   - 每文件条目统计
 *   - 疑似验证轮标记（带行号和内容片段）
 *   - 按日期汇总，方便决策清理范围
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SESSIONS_DIR = path.join(ROOT, 'data', 'sessions');

// ── 启发式规则 ──

const VERIFICATION_PATTERNS = [
  /\[[^\]]*(?:上次聊到|系统提示|prompt|上下文|系统)[^\]]*\]/i,       // 系统注入标记
  /^(测试|test|smoke|验证|check|hello|你好|hi\b)/i,                      // 测试问候
  /^(搜索\s*[：:]?\s*|帮我|查一下|查询)\s*(北京天气|沧州|新鲜事|新闻)/i, // 验证搜索
  /^(现在有啥|今天天气|帮我瞅|帮我查)/i,                                  // 验证类短问
  /^[A-Za-z]{1,5}\s*$/i,                                                // 单英文词
];

const SHORT_ENGLISH_RE = /^[A-Za-z][A-Za-z\s.'?!]{0,30}$/;  // 纯短英文
const SYSTEM_INJECTION_RE = /^\[/;                              // 方括号开头 = 系统注入

function isLikelyVerification(entry, index, allEntries) {
  const user = (entry.user || '').trim();
  const assistant = (entry.assistant || '').trim();
  if (!user) return false;

  // 规则1：系统注入标记
  if (SYSTEM_INJECTION_RE.test(user)) return { confidence: 'high', reason: '系统提示词注入' };

  // 规则2：验证关键词
  for (const pat of VERIFICATION_PATTERNS) {
    if (pat.test(user)) return { confidence: 'high', reason: '匹配验证模式' };
  }

  // 规则3：纯短英文碎片（LLM 调试）
  if (SHORT_ENGLISH_RE.test(user) && user.split(/\s+/).length <= 5) {
    return { confidence: 'medium', reason: '短英文碎片' };
  }

  // 规则4：连续相同问法（后面单独统计）
  return null;
}

function detectRepeatedPatterns(entries) {
  const counts = new Map();
  for (const e of entries) {
    const key = (e.user || '').trim().slice(0, 30);
    if (!key) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  // 出现 3 次以上且内容极短
  const repeated = [];
  for (const [key, count] of counts) {
    if (count >= 3 && key.length < 40) {
      repeated.push({ text: key, count });
    }
  }
  return repeated;
}

// ── 主逻辑 ──

function auditFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf-8');
  const lines = raw.trim().split('\n').filter(Boolean);
  const entries = [];
  let damaged = 0;

  for (let i = 0; i < lines.length; i++) {
    try {
      const parsed = JSON.parse(lines[i]);
      if (!parsed || typeof parsed.timestamp !== 'number') { damaged++; continue; }
      entries.push({ ...parsed, _line: i + 1 });
    } catch { damaged++; }
  }

  const flagged = [];
  for (let i = 0; i < entries.length; i++) {
    const result = isLikelyVerification(entries[i], i, entries);
    if (result) {
      flagged.push({ ...entries[i], ...result });
    }
  }

  const repeated = detectRepeatedPatterns(entries);

  return { file: path.basename(filePath), entries, flagged, repeated, damaged };
}

function auditAll(targetDate) {
  const files = fs.readdirSync(SESSIONS_DIR)
    .filter(f => f.endsWith('.jsonl') && !f.includes('.pre-per-day'))
    .sort();

  const results = [];
  for (const f of files) {
    if (targetDate && !f.startsWith(targetDate)) continue;
    results.push(auditFile(path.join(SESSIONS_DIR, f)));
  }

  return results;
}

// ── 输出报告 ──

function printReport(results) {
  console.log('\n📊 Session 验证消息审计报告\n');
  console.log('═'.repeat(60));

  let totalEntries = 0, totalFlagged = 0;

  for (const r of results) {
    console.log(`\n📅 ${r.file}  (${r.entries.length} 条, 损坏 ${r.damaged} 条)`);
    if (r.flagged.length > 0) {
      for (const f of r.flagged) {
        const snippet = (f.user || '').slice(0, 60);
        console.log(`  ⚠️  L${f._line} [${f.confidence}] ${f.reason}: "${snippet}"`);
        totalFlagged++;
      }
    }
    if (r.repeated.length > 0) {
      for (const p of r.repeated) {
        console.log(`  🔁 重复 ${p.count} 次: "${p.text}"`);
      }
    }
    if (r.flagged.length === 0 && r.repeated.length === 0) {
      console.log('  ✅ 未发现明显验证消息');
    }
    totalEntries += r.entries.length;
  }

  console.log('\n' + '═'.repeat(60));
  console.log(`总计: ${totalEntries} 条, 疑似验证 ${totalFlagged} 条`);
  console.log('═'.repeat(60));

  if (totalFlagged > 0) {
    console.log('\n💡 建议操作：');
    console.log('  1. 看上面的报告，确认哪些日期有验证消息');
    console.log('  2. 确认后可以手动删除或标记对应文件');
    console.log('  3. 以后验证请使用 scripts/sandbox.js 启动沙箱');
  }
}

// ── CLI ──

const targetDate = process.argv.includes('--date')
  ? process.argv[process.argv.indexOf('--date') + 1]
  : null;

const results = auditAll(targetDate);
if (results.length === 0) {
  console.log('没有找到 session 文件。');
  process.exit(0);
}
printReport(results);
