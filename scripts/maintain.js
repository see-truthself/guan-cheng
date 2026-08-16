/**
 * scripts/maintain.js — 观澄记忆维护入口
 *
 * 用法：
 *   node scripts/maintain.js distill  [--dry-run] [--days 7]
 *   node scripts/maintain.js dedupe   [--dry-run]
 *   node scripts/maintain.js archive  [--dry-run] [--days 30]
 *   node scripts/maintain.js reflect  [--dry-run] [--days 1]   # LLM 反思 → Obsidian（L4 回流）
 *   node scripts/maintain.js report   [--days 7]
 *   node scripts/maintain.js health
 *   node scripts/maintain.js all      [--dry-run]               # distill + dedupe + archive + report + health
 *
 * 幂等，可重复执行；定时任务直接调 all。
 */

const path = require('path');
const maintain = require('../lib/maintain.js');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.GUANCHENG_DATA_DIR || path.join(ROOT, 'data');

function parseArgs(argv) {
  const opts = { dryRun: false, days: null, llm: false };
  const cmd = argv[0] || 'health';
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--days') opts.days = parseInt(argv[++i], 10);
    else if (a === '--llm') opts.llm = true;
  }
  return { cmd, opts };
}

function fmt(result) {
  console.log(JSON.stringify(result, null, 2));
}

async function main() {
  const { cmd, opts } = parseArgs(process.argv.slice(2));
  const days = opts.days || 7;

  switch (cmd) {
    case 'distill': {
      const r = maintain.distill(DATA_DIR, { days, dryRun: opts.dryRun });
      console.log(opts.dryRun ? '[dry-run] 蒸馏候选:' : '[distill] 完成:');
      fmt(r);
      break;
    }
    case 'dedupe': {
      const r = maintain.dedupe(DATA_DIR, { dryRun: opts.dryRun });
      console.log(`[dedupe] ${opts.dryRun ? '[dry-run] ' : ''}回填指纹 ${r.backfilled} 条，superseded ${r.superseded} 条`);
      break;
    }
    case 'archive': {
      const r = maintain.archiveEvents(DATA_DIR, { days: opts.days || 30, dryRun: opts.dryRun });
      console.log(`[archive] ${opts.dryRun ? '[dry-run] ' : ''}归档 ${r.archived} 条，保留 ${r.kept} 条`);
      break;
    }
    case 'report': {
      console.log(maintain.buildTokenReport(DATA_DIR, days));
      break;
    }
    case 'health': {
      const h = maintain.healthCheck(DATA_DIR);
      console.log('[health] 记忆体检:');
      fmt(h);
      break;
    }
    case 'reflect': {
      const { complete } = require('../lib/llm.js');
      const gen = await maintain.generateReflection({
        dataDir: DATA_DIR,
        llmComplete: complete,
        days: opts.days || 1,
      });
      if (!gen) {
        console.log('[reflect] 最近没有对话记录，跳过');
        break;
      }
      const cfgPath = path.join(DATA_DIR, 'obsidian-config.json');
      const vault = (JSON.parse(require('fs').readFileSync(cfgPath, 'utf-8')).vault) || null;
      if (opts.dryRun) {
        console.log('[reflect] [dry-run] 反思内容:');
        console.log(gen.text);
        break;
      }
      if (!vault) {
        console.log('[reflect] 未配置 Obsidian vault（data/obsidian-config.json），跳过写入');
        break;
      }
      const w = maintain.writeReflection({ vault, text: gen.text });
      console.log(`[reflect] 已写入 ${w.file}`);
      break;
    }
    case 'all': {
      for (const sub of ['distill', 'dedupe', 'archive', 'report', 'health']) {
        console.log(`\n=== ${sub} ===`);
        try {
          if (sub === 'distill') {
            fmt(maintain.distill(DATA_DIR, { days, dryRun: opts.dryRun }));
          } else if (sub === 'dedupe') {
            fmt(maintain.dedupe(DATA_DIR, { dryRun: opts.dryRun }));
          } else if (sub === 'archive') {
            fmt(maintain.archiveEvents(DATA_DIR, { days: 30, dryRun: opts.dryRun }));
          } else if (sub === 'report') {
            console.log(maintain.buildTokenReport(DATA_DIR, days));
          } else if (sub === 'health') {
            fmt(maintain.healthCheck(DATA_DIR));
          }
        } catch (e) {
          console.error(`[maintain] ${sub} 失败: ${e.message}`);
        }
      }
      break;
    }
    default: {
      console.log(`未知命令: ${cmd}`);
      console.log('可用: distill | dedupe | archive | reflect | report | health | all');
      process.exitCode = 1;
    }
  }
}

main().catch(e => {
  console.error('[maintain] 执行失败:', e.message);
  process.exitCode = 1;
});
