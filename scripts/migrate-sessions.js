/**
 * scripts/migrate-sessions.js — 一次性迁移：current.jsonl → per-day 文件
 *
 * 用法：node scripts/migrate-sessions.js
 *
 * 行为：
 *   1. 读 data/sessions/current.jsonl（每行 {timestamp, user, assistant}）
 *   2. 按 timestamp 的本地日期分到 sessions/YYYY-MM-DD.jsonl
 *   3. 拆完后 rename current.jsonl → current.jsonl.pre-per-day
 *   4. 输出迁移报告（每文件条目数、总条目数、损坏行数）
 *
 * 幂等：如果 current.jsonl 不存在或已标记为 .pre-per-day，跳过。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SESSIONS_DIR = path.join(ROOT, 'data', 'sessions');
const CURRENT_FILE = path.join(SESSIONS_DIR, 'current.jsonl');
const DEPRECATED_FILE = path.join(SESSIONS_DIR, 'current.jsonl.pre-per-day');

function dateStrFromTs(ts) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function migrate() {
  // 幂等检查
  if (!fs.existsSync(CURRENT_FILE)) {
    if (fs.existsSync(DEPRECATED_FILE)) {
      console.log('✅ 已迁移过（current.jsonl.pre-per-day 存在），跳过。');
    } else {
      console.log('ℹ️  current.jsonl 不存在，无需迁移。');
    }
    process.exit(0);
  }

  console.log('📖 读取 current.jsonl ...');
  const raw = fs.readFileSync(CURRENT_FILE, 'utf-8');
  const lines = raw.trim().split('\n').filter(Boolean);

  // 按日期分组
  const byDate = new Map();
  let damaged = 0;

  for (const line of lines) {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      damaged++;
      continue;
    }
    if (!parsed || typeof parsed.timestamp !== 'number') {
      damaged++;
      continue;
    }
    const ds = dateStrFromTs(parsed.timestamp);
    if (!byDate.has(ds)) byDate.set(ds, []);
    byDate.get(ds).push(parsed);
  }

  // 写 per-day 文件
  const report = [];
  for (const [ds, entries] of byDate) {
    const fp = path.join(SESSIONS_DIR, `${ds}.jsonl`);
    const content = entries.map(e => JSON.stringify(e)).join('\n') + '\n';
    fs.writeFileSync(fp, content, 'utf-8');
    report.push({ date: ds, count: entries.length });
    console.log(`  ${ds}: ${entries.length} 条 → ${path.basename(fp)}`);
  }

  // rename 原文件
  if (fs.existsSync(DEPRECATED_FILE)) {
    fs.unlinkSync(DEPRECATED_FILE);
  }
  fs.renameSync(CURRENT_FILE, DEPRECATED_FILE);
  console.log(`\n✅ 迁移完成：${report.length} 个日期文件，共 ${lines.length - damaged} 条（损坏 ${damaged} 条）`);
  console.log(`   原文件已归档为 ${path.basename(DEPRECATED_FILE)}`);

  // 按日期排序输出报告
  report.sort((a, b) => a.date.localeCompare(b.date));
  console.log('\n📊 日期分布：');
  for (const r of report) {
    console.log(`  ${r.date}: ${r.count} 条`);
  }
}

migrate();
