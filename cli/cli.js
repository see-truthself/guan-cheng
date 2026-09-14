#!/usr/bin/env node
/**
 * cli.js — GuanCheng Terminal Lifeform
 *
 * 设计规范：观澄 Terminal Lifeform v1
 * ASCII → Unicode → PNG 三层降级
 */

import chalk from 'chalk';
import readline from 'readline';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Soul } from './soul/loop.js';
import { MODEL_NAME } from './soul/llm.js';

const VERSION = '0.1.0';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ── 环境变量感知 ──
function findEnvPath() {
  const candidates = [
    path.join(__dirname, '..', '.env.local'),
    path.join(__dirname, '..', '..', '.env.local'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return path.resolve(p);
  }
  return null;
}

function countEnvVars() {
  try {
    const fp = findEnvPath();
    if (!fp) return 0;
    const content = fs.readFileSync(fp, 'utf-8');
    return content.split('\n')
      .filter(line => line.trim() && !line.trim().startsWith('#'))
      .length;
  } catch { return 0; }
}

// ── 颜色 ──
const C_GR    = chalk.gray;
const C_WHITE = chalk.white;
const C_ACC   = chalk.hex('#C75B3A');
const C_DIM   = chalk.hex('#5B5B5B');
const C_SPRITE = chalk.hex('#8FA89B');  // 精灵色

// ── 状态 ──
let currentState = 'listening';
const STATE_SPRITE = {
  idle:      '(- -)',
  thinking:  '(• •)',
  speaking:  '(◡ ◡)',
  listening:'(◎ ◎)',
  tool:      '(✦ ✦)',
  success:   '(^ ^)',
  error:     '(× ×)',
};
const STATE_TEXT = {
  idle:      '澄息中',
  thinking:  '观照中',
  speaking:  '落笔中',
  listening: '倾听中',
  tool:      '行于外',
  success:   '已澄',
  error:     '墨迹散了',
};

// ── 紧凑 Header ──
function printHeader() {
  const W = Math.min(process.stdout.columns || 80, 72) - 1;
  const cwd = process.cwd();
  const envCount = countEnvVars();
  const envPath = findEnvPath();
  const envDisplay = envPath
    ? envPath.replace(/^[A-Z]:\\Users\\[^\\]+\\/, '')
    : '未找到';

  const hr = '─'.repeat(W);

  const modelLine = `◎ ${MODEL_NAME}`;
  const cloudLine = `◎ StepFun Cloud`;
  const confidantLine = `◎ confidant.identity`;
  const envLine = `◈ injected env · ${envCount} from ${envDisplay}  [E]`;

  // ◎ 三行从固定列开始，右边框统一在 W 列
  const INFO_COL = 44;

  const infoLine = (content) => {
    const vis = content.replace(/\x1b\[[0-9;]*m/g, '').length;
    const leftPad = INFO_COL - 2;
    const rightPad = Math.max(0, W - INFO_COL - vis);
    return C_DIM('│') + '  ' + ' '.repeat(leftPad) + content + ' '.repeat(rightPad) + C_DIM('│');
  };

  // 左对齐行（版本、env）
  const leftLine = (content) => {
    const vis = content.replace(/\x1b\[[0-9;]*m/g, '').length;
    const pad = Math.max(0, W - 2 - vis);
    return C_DIM('│') + '  ' + content + ' '.repeat(pad) + C_DIM('│');
  };

  console.log('');
  console.log(C_DIM(`GuanCheng CLI · ${cwd}`));
  console.log(C_DIM('┌' + hr + '┐'));
  console.log(leftLine(C_WHITE(`GuanCheng v${VERSION}`)));
  console.log(infoLine(C_DIM(modelLine)));
  console.log(infoLine(C_DIM(cloudLine)));
  console.log(infoLine(C_DIM(confidantLine)));
  console.log(leftLine(C_DIM(envLine)));
  console.log(C_DIM('└' + hr + '┘'));
  console.log('');
}

// ── 命令列表 ──
const COMMANDS = [
  ['/help',    '帮助'],
  ['/clear',   '清空对话'],
  ['/memory',  '记忆摘要'],
  ['/l2',      '经验教训'],
  ['/l1',      '用户画像'],
  ['/l2add',   '添加经验'],
  ['/l1edit',  '编辑画像'],
  ['/quit',    '退出'],
];

function showCommands() {
  console.log(chalk.hex('#8FA89B')('\n  观澄命令:'));
  COMMANDS.forEach(([cmd, desc]) => {
    console.log('    ' + chalk.hex('#8FA89B')(cmd) + C_DIM(' — ') + C_WHITE(desc));
  });
  console.log('');
}

// ── REPL ──
function createRepl(soul) {
  function setStatus(state) {
    currentState = state;
    const sprite = STATE_SPRITE[state] || STATE_SPRITE.listening;
    const text = STATE_TEXT[state] || STATE_TEXT.listening;
    rl.setPrompt(C_SPRITE(`${sprite} ${text} `) + C_GR('❯ '));
    rl.prompt(false);
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: C_SPRITE(`${STATE_SPRITE.listening} ${STATE_TEXT.listening} `) + C_GR('❯ '),
  });

  printHeader();
  rl.prompt(true);

  rl.on('line', async (line) => {
    const input = line.trim();
    if (!input) { rl.prompt(); return; }

    if (input === '/') {
      showCommands();
      setStatus('listening');
      rl.prompt(); return;
    }

    switch (input) {
      case '/quit': case '/exit':
        rl.close();
        return;

      case '/help':
        showCommands();
        setStatus('listening');
        rl.prompt(); return;

      case '/clear':
        soul.messages = [];
        soul.turnCount = 0;
        console.log(C_GR('[对话已清空]'));
        setStatus('listening');
        rl.prompt(); return;

      case '/memory': {
        const { buildMemoryContext } = await import('./tools/memory.js');
        const ctx = buildMemoryContext();
        if (ctx) console.log(C_WHITE(ctx));
        else console.log(C_GR('[记忆为空]'));
        setStatus('listening');
        rl.prompt(); return;
      }

      case '/l2': {
        const { getL2 } = await import('./tools/memory.js');
        const items = getL2({ limit: 10 });
        if (!items.length) { console.log(C_GR('[L2 为空]')); rl.prompt(); return; }
        items.forEach(i => console.log(C_ACC(`[${i.category}]`) + ' ' + C_WHITE(i.content)));
        setStatus('listening');
        rl.prompt(); return;
      }

      case '/l1': {
        const profile = await import('./tools/memory.js').then(m => m.loadL1());
        console.log(C_WHITE(JSON.stringify(profile, null, 2)));
        setStatus('listening');
        rl.prompt(); return;
      }

      case '/l2add': {
        const { addL2 } = await import('./tools/memory.js');
        const ask = (q) => new Promise(r => rl.question(C_GR(q), r));
        const cat = (await ask('类别 (lesson/wisdom/pattern/decision): ')).trim() || 'general';
        const content = (await ask('内容: ')).trim();
        const tagsStr = (await ask('标签 (逗号分隔): ')).trim();
        if (content) {
          addL2({ category: cat, content, tags: tagsStr.split(',').map(t => t.trim()).filter(Boolean) });
          console.log(chalk.green('[已添加到 L2]'));
        }
        setStatus('listening');
        rl.prompt(); return;
      }

      case '/l1edit': {
        const { loadL1, saveL1 } = await import('./tools/memory.js');
        const profile = loadL1();
        const ask = (q) => new Promise(r => rl.question(C_GR(q), r));
        profile.basics = (await ask('基础信息: ')).trim();
        saveL1(profile);
        console.log(chalk.green('[L1 画像已更新]'));
        setStatus('listening');
        rl.prompt(); return;
      }
    }

    // 正常对话：流式输出
    setStatus('thinking');
    let fullText = '';
    let firstToken = true;
    try {
      await soul.processTurn(input, {
        onToken: (token) => {
          if (firstToken) {
            setStatus('speaking');
            firstToken = false;
          }
          process.stdout.write(C_WHITE(token));
          fullText += token;
        },
        onToolCall: ({ name, input }) => {
          setStatus('tool');
          process.stdout.write(C_DIM(`\n  ⚡ ${name}: ${input.slice(0, 60)}...\n`));
        },
        onDone: () => {
          process.stdout.write('\n');
          setStatus('listening');
        },
      });
    } catch (err) {
      process.stdout.write(chalk.red(`[${err.message}]\n`));
      setStatus('error');
      setTimeout(() => setStatus('listening'), 2000);
    }

    rl.prompt();
  });

  rl.on('close', () => {
    console.log(C_GR('\n🍃 墨迹暂散，再见。'));
    process.exit(0);
  });
}

// ── 启动 ──
async function main() {
  if (process.argv[2] === '--test') {
    console.log(C_GR('测试 StepFun 连接…'));
    try {
      const soul = new Soul();
      const result = await soul.processTurn('你好，说一句话。');
      console.log(chalk.green('\n连接正常。'));
      console.log(C_GR(result.slice(0, 60)));
    } catch (err) {
      console.log(chalk.red(`失败: ${err.message}`));
      process.exit(1);
    }
    return;
  }

  const soul = new Soul();
  // MCP 四肢（与 Web 对齐）：真启动才挂，失败静默——CLI 没有 MCP 也能干活
  try {
    require('../lib/harness/mcp.js').loadMcpTools().then(s => {
      if (s.tools > 0) console.log(chalk.dim(`[mcp] CLI 挂载 ${s.servers} 服务器 / ${s.tools} 工具`));
    }).catch(() => {});
  } catch { /* SDK 未装 */ }
  createRepl(soul);
}

main().catch(err => {
  console.error(chalk.red('启动失败:'), err.message);
  process.exit(1);
});
