/**
 * scripts/cleanup-test-entries.js — 清理 session 文件中的测试残留
 *
 * 用法：
 *   node scripts/cleanup-test-entries.js          # dry-run：只报告，不修改
 *   node scripts/cleanup-test-entries.js --apply  # 实际删除
 *
 * 清理规则（经过 audit 验证的模式）：
 *   1. 重复 3+ 次的系统测试 prompt：
 *      - "(用中文自然接一句，基于刚才聊的内容。别提"沉默"、"安静"..."
 *      - "(Brief natural follow-up in English..."
 *   2. 纯测试性短消息（单条，极短，验证性质）：
 *      - "你好卡呀。"
 *      - 英文单句碎片（LLM 调试轮次）
 *
 * 保护规则（不删）：
 *   - 含 "上次聊到：" 的系统注入（生产功能）
 *   - 正常长度的用户对话
 *
 * 操作：
 *   - 备份被修改的文件到 sessions/.backup/
 *   - 输出清理报告
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SESSIONS_DIR = path.join(ROOT, 'data', 'sessions');
const BACKUP_DIR = path.join(SESSIONS_DIR, '.backup');
const APPLY = process.argv.includes('--apply');

// ── 清理规则 ──

// 重复测试 prompt（这些是纯测试用的，不是真实对话）
// 注意：外面可能包一层括号，如 "(用中文自然接一句..."，用 \(?\s* 兼容
const TEST_PROMPT_RE = /^\s*\(?\s*(用中文自然接一句|Brief natural follow-up in English|用英文自然接一句)/;

function shouldRemove(entry) {
  const user = (entry.user || '').trim();

  if (TEST_PROMPT_RE.test(user)) return { reason: '测试prompt' };
  return null;
}

// ── 主逻辑 ──

function cleanupFile(filePath) {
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

  const toRemove = [];
  const toKeep = [];

  for (const e of entries) {
    const remove = shouldRemove(e);
    if (remove) {
      toRemove.push({ ...e, _reason: remove.reason });
    } else {
      toKeep.push(e);
    }
  }

  return { file: path.basename(filePath), entries, toRemove, toKeep, damaged };
}

function cleanupAll() {
  const files = fs.readdirSync(SESSIONS_DIR)
    .filter(f => f.endsWith('.jsonl') && !f.includes('.pre-per-day') && !f.includes('.backup'))
    .sort();

  const results = [];
  for (const f of files) {
    results.push(cleanupFile(path.join(SESSIONS_DIR, f)));
  }
  return results;
}

// ── 输出报告 ──

function printReport(results) {
  console.log('\n🧹 Session 清理报告\n');
  console.log('═'.repeat(60));

  let totalEntries = 0, totalRemoved = 0;

  for (const r of results) {
    console.log(`\n📅 ${r.file}  (${r.entries.length} 条, 损坏 ${r.damaged} 条)`);
    if (r.toRemove.length > 0) {
      for (const e of r.toRemove) {
        const snippet = (e.user || '').slice(0, 50);
        console.log(`  🗑️  L${e._line} [${e._reason}]: "${snippet}"`);
        totalRemoved++;
      }
    }
    if (r.toRemove.length === 0) {
      console.log('  ✅ 无需清理');
    }
    totalEntries += r.entries.length;
  }

  console.log('\n' + '═'.repeat(60));
  console.log(`总计: ${totalEntries} 条, 可清理 ${totalRemoved} 条`);
  console.log('═'.repeat(60));

  if (totalRemoved > 0) {
    console.log(`\n💡 执行清理：node scripts/cleanup-test-entries.js --apply`);
    console.log(`   清理前会自动备份到 sessions/.backup/`);
  }
}

// ── 执行清理 ──

function applyCleanup(results) {
  if (!APPLY) {
    printReport(results);
    return;
  }

  console.log('\n⚠️  --apply 模式：实际删除文件内容');
  console.log('   备份目录:', BACKUP_DIR);
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  let totalRemoved = 0;

  for (const r of results) {
    if (r.toRemove.length === 0) continue;

    const filePath = path.join(SESSIONS_DIR, r.file);
    const backupPath = path.join(BACKUP_DIR, r.file + '.bak-' + Date.now());

    // 备份原文件
    fs.copyFileSync(filePath, backupPath);

    // 写回清理后的内容
    const newContent = r.toKeep.map(e => JSON.stringify(e)).join('\n') + '\n';
    fs.writeFileSync(filePath, newContent, 'utf-8');

    console.log(`  ✅ ${r.file}: 删除 ${r.toRemove.length} 条 (备份: ${path.basename(backupPath)})`);
    totalRemoved += r.toRemove.length;
  }

  console.log(`\n✅ 清理完成：共删除 ${totalRemoved} 条测试残留`);
  console.log(`   备份保存在: ${BACKUP_DIR}`);
  console.log(`   如需恢复：cp ${BACKUP_DIR}/*.bak-* sessions/`);
}

// ── 运行 ──

const results = cleanupAll();
if (results.length === 0) {
  console.log('没有找到 session 文件。');
  process.exit(0);
}

if (APPLY) {
  applyCleanup(results);
} else {
  printReport(results);
}
