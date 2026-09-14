#!/usr/bin/env node
/**
 * scripts/cleanup-repo.js — 仓库残留清理（幂等，默认 dry-run）
 *
 * 用法：
 *   node scripts/cleanup-repo.js           # 干跑：只列清单，不动手
 *   node scripts/cleanup-repo.js --apply   # 真正搬进 archive/<日期>-cleanup/
 *
 * 设计约定（与 scripts/maintain.js 一致）：
 *   - 默认不动手，先看清单
 *   - 只搬不删：目标是 archive/<日期>-cleanup/，随时能捞回来
 *   - 幂等：已搬走的条目自动跳过
 *   - 安全边界：只允许搬 repo 根以内的路径
 */

require('./../lib/env.js');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const APPLY = process.argv.includes('--apply');
const stamp = new Date().toISOString().slice(0, 10);
const DEST_DIR = path.join(root, 'archive', `${stamp}-cleanup`);

/** 待清理清单：p = 相对仓库根的路径，why = 为什么可以搬 */
const ITEMS = [
  { p: '.tmp-server.log',             why: '15MB 启动日志累积（*.log 已 gitignore，纯占用）' },
  { p: 'data/wechat_page.html',       why: '3.8MB 网页抓取残留，零引用' },
  { p: 'data/wechat_article.txt',     why: '抓取残留，零引用' },
  { p: 'data/claude_notes.txt',       why: '早期外部笔记导入残留，零引用' },
  { p: 'data/claude_code_notes.txt',  why: '早期外部笔记导入残留，零引用' },
  { p: 'data/ganhuo_extracted.txt',   why: '抓取残留，零引用' },
  { p: 'scripts/__pycache__',         why: 'Python 字节码缓存，构建产物' },
  { p: 'cli/identity/confidant.json', why: '孤儿人设副本：无任何代码读取，且与 data/confidant.json 已分叉' },
  { p: 'tmp_add_python_path.ps1',     why: '一次性 Python 路径修补脚本（2026-08-05），已无用途' },
  {
    p: '我的照片.jpg',
    why: '与 photo.jpg 字节完全相同（md5 一致），重复副本',
    // 搬之前必须验证：若与 photo.jpg 不再是同一张，就不动它
    guard: (abs) => {
      const twin = path.join(root, 'photo.jpg');
      if (!fs.existsSync(twin)) return 'photo.jpg 不存在，跳过（不敢盲搬）';
      const md5 = (f) => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
      if (md5(abs) !== md5(twin)) return '与 photo.jpg 内容不同，不是重复副本，跳过';
      return null;
    },
  },
];

function humanSize(abs) {
  const stat = fs.statSync(abs);
  if (stat.isDirectory()) {
    let total = 0;
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const p = path.join(abs, e.name);
      total += e.isDirectory() ? humanSize(p) : fs.statSync(p).size;
    }
    return total;
  }
  return stat.size;
}

function fmt(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${bytes}B`;
}

// 安全边界：解析后必须仍在仓库根内
function safeJoin(rel) {
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    throw new Error(`拒绝处理仓库外的路径: ${rel}`);
  }
  return abs;
}

let totalBytes = 0;
const plan = [];

console.log(`\n仓库残留清理 ${APPLY ? '（执行模式）' : '（dry-run，未改动任何文件）'}\n`);

for (const item of ITEMS) {
  const abs = safeJoin(item.p);
  if (!fs.existsSync(abs)) {
    console.log(`  - 跳过 ${item.p}（已不存在，可能已清理）`);
    continue;
  }
  if (item.guard) {
    const reason = item.guard(abs);
    if (reason) {
      console.log(`  - 跳过 ${item.p}：${reason}`);
      continue;
    }
  }
  const size = humanSize(abs);
  totalBytes += size;
  plan.push({ ...item, abs, size });
  console.log(`  ${fmt(size).padStart(8)}  ${item.p}`);
  console.log(`             └─ ${item.why}`);
}

if (!plan.length) {
  console.log('\n没有需要清理的内容。\n');
  process.exit(0);
}

console.log(`\n合计 ${fmt(totalBytes)}，目标目录：${path.relative(root, DEST_DIR)}`);

if (!APPLY) {
  console.log('\n这是 dry-run。确认无误后执行：node scripts/cleanup-repo.js --apply\n');
  process.exit(0);
}

fs.mkdirSync(DEST_DIR, { recursive: true });
let moved = 0;
for (const item of plan) {
  // 目标名保留原始相对路径结构，避免同名覆盖
  const target = path.join(DEST_DIR, item.p.replace(/[\\/]/g, '__'));
  try {
    fs.renameSync(item.abs, target);
    console.log(`已归档 ${item.p} → ${path.relative(root, target)}`);
    moved++;
  } catch (e) {
    console.error(`归档失败 ${item.p}: ${e.message}`);
  }
}

console.log(`\n完成：${moved}/${plan.length} 项已移入 ${path.relative(root, DEST_DIR)}`);
console.log('（只搬不删，后悔了从这里捞回来即可）\n');
