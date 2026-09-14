/**
 * scripts/prompt-audit.js — system prompt 成本审计
 *
 * 用法：
 *   node scripts/prompt-audit.js                  # 离线抽查：代表性问题 × 模式，逐份分块
 *   node scripts/prompt-audit.js --live           # 真实遥测：聚合 data/prompt-breakdown.jsonl
 *   node scripts/prompt-audit.js --live --days 30 # 指定窗口（--days 0 = 全部）
 *   node scripts/prompt-audit.js --json           # 输出 JSON（喂给别的工具/脚本）
 *
 * 只读：不写遥测。改完 prompt 后跑一次 --live 对比，涨没涨一目了然。
 */

const path = require('path');
const report = require('../lib/prompt-report.js');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.GUANCHENG_DATA_DIR || path.join(ROOT, 'data');

function parseArgs(argv) {
  const opts = { live: false, json: false, days: 7 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--live') opts.live = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--days') opts.days = parseInt(argv[++i], 10);
  }
  if (Number.isNaN(opts.days)) opts.days = 7;
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.live) {
    const records = require('../lib/token-meter.js').readPromptBreakdown(20000, DATA_DIR)
      .filter(r => r && r.source !== 'audit' && (opts.days <= 0 || r.timestamp >= Date.now() - opts.days * 86400000));
    if (opts.json) {
      console.log(JSON.stringify(
        require('../lib/token-meter.js').aggregateBreakdown(records), null, 2
      ));
      return;
    }
    console.log(report.buildLiveReport(DATA_DIR, opts.days));
    return;
  }

  const audits = report.auditSamples({ projectRoot: ROOT, dataDir: DATA_DIR });
  if (opts.json) {
    console.log(JSON.stringify(audits, null, 2));
    return;
  }
  console.log(report.renderAudit(audits));
  console.log('');
  console.log('提示：这是"设计上"的构成。要看"实际上"贵在哪，跑 node scripts/prompt-audit.js --live');
}

try {
  main();
} catch (e) {
  console.error('[prompt-audit] 失败:', e.message);
  process.exitCode = 1;
}
