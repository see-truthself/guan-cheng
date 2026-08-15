#!/usr/bin/env node
/**
 * distill.js — 自动蒸馏脚本
 *
 * 数据源（Claude Code 实际产生的文件）：
 *   file-history/  — 改了什么文件（symlink → 文件名）
 *   shell-snapshots/ — 执行了什么 shell 命令
 *   sessions/*.json   — session 元数据（sessionId、启动时间）
 *
 * 不做的事：
 *   - 不读 history.jsonl（只记第一条消息，当前 session 根本没录入）
 *   - 不尝试解析对话内容（Claude 不把对话写磁盘）
 *
 * 流程：
 *   1. 找当前 session（最近修改的 sessions/*.json）
 *   2. 读 file-history（最近 N 分钟有改动的文件）
 *   3. 读 shell-snapshots（最近 N 分钟执行的命令）
 *   4. 从文件名/命令内容检测主题
 *   5. 判断是否有实质产出
 *   6. 写 dynamic/sessions/{date}.md
 *   7. 够格的晋升 long-term/
 *   8. 更新 distillation-log.md
 *   9. 清理 .distill-pending
 *
 * 设计原则：宁可漏，不可崩。所有错误都是"跳过，继续"。
 */

const fs = require('fs');
const path = require('path');

// ── 配置 ──
const PROJECT_ROOT = path.resolve(__dirname, '..');
const MEMORY_DIR = path.resolve(PROJECT_ROOT, '..', '..', '.claude', 'memory');
const CLAUDE_DIR = path.resolve(PROJECT_ROOT, '..', '..', '.claude');

const SESSIONS_DIR = path.resolve(CLAUDE_DIR, 'sessions');
const FILE_HISTORY_DIR = path.resolve(CLAUDE_DIR, 'file-history');
const SHELL_SNAPSHOTS_DIR = path.resolve(CLAUDE_DIR, 'shell-snapshots');

const DYNAMIC_SESSIONS = path.resolve(MEMORY_DIR, 'dynamic', 'sessions');
const LONG_TERM = path.resolve(MEMORY_DIR, 'long-term');
const DISTILL_LOG = path.resolve(MEMORY_DIR, 'short-term', 'distillation-log.md');
const DISTILL_PENDING = path.resolve(MEMORY_DIR, 'short-term', '.distill-pending');

// 窗口：只看最近 N 分钟内的活动
const WINDOW_MINUTES = 60;

// ── 工具函数 ──
function safeRead(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, 'utf-8');
  } catch (e) {
    return null;
  }
}

function safeWrite(filePath, content) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf-8');
    return true;
  } catch (e) {
    console.error(`[distill] 写入失败: ${filePath} — ${e.message}`);
    return false;
  }
}

function now() {
  return new Date().toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai'
  });
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ── 1. 获取当前 sessionId ──
function getCurrentSessionId() {
  try {
    const files = fs.readdirSync(SESSIONS_DIR).filter(f => f.endsWith('.json'));
    if (files.length === 0) return null;
    const sorted = files.sort((a, b) => {
      const ta = fs.statSync(path.join(SESSIONS_DIR, a)).mtimeMs;
      const tb = fs.statSync(path.join(SESSIONS_DIR, b)).mtimeMs;
      return tb - ta;
    });
    const content = safeRead(path.join(SESSIONS_DIR, sorted[0]));
    if (content) {
      const data = JSON.parse(content);
      return data.sessionId || null;
    }
  } catch (e) { /* ignore */ }
  return null;
}

// ── 2. 读取文件改动（file-history）──
function readFileChanges() {
  const changes = [];
  const cutoff = Date.now() - WINDOW_MINUTES * 60 * 1000;
  try {
    const dirs = fs.readdirSync(FILE_HISTORY_DIR);
    for (const dir of dirs) {
      const dirPath = path.join(FILE_HISTORY_DIR, dir);
      if (!fs.statSync(dirPath).isDirectory()) continue;
      try {
        const files = fs.readdirSync(dirPath);
        for (const f of files) {
          const fPath = path.join(dirPath, f);
          try {
            const stat = fs.statSync(fPath);
            if (stat.mtimeMs > cutoff) {
              // 从 symlink target 提取文件名
              const target = fs.readlinkSync(fPath);
              const fileName = path.basename(target.replace(/\\/g, '/'));
              changes.push(fileName);
            }
          } catch (e) { /* skip */ }
        }
      } catch (e) { /* skip */ }
    }
  } catch (e) { /* ignore */ }
  return [...new Set(changes)];
}

// ── 3. 读取 shell 快照中的命令 ──
function readShellCommands() {
  const commands = [];
  const cutoff = Date.now() - WINDOW_MINUTES * 60 * 1000;
  try {
    const files = fs.readdirSync(SHELL_SNAPSHOTS_DIR).filter(f => f.startsWith('snapshot-'));
    for (const f of files) {
      const fPath = path.join(SHELL_SNAPSHOTS_DIR, f);
      try {
        const stat = fs.statSync(fPath);
        if (stat.mtimeMs > cutoff) {
          commands.push(f);
        }
      } catch (e) { /* skip */ }
    }
  } catch (e) { /* ignore */ }
  return commands;
}

// ── 4. 主题关键词映射 ──
const TOPIC_KEYWORDS = {
  '观澄': ['观澄', 'guan-cheng', 'confidant', 'server.js', 'cli.js', 'web ui', '本地'],
  '记忆系统': ['蒸馏', '记忆', 'memory', 'hook', 'session-start', 'session-end', 'prompt', 'L1', 'L2', 'L3'],
  'Python': ['python', 'print', 'REPL', 'pip', 'py'],
  '工具排查': ['openclaw', 'TTY', 'npm', 'node', '安装'],
  '桌面宠物': ['桌面', '宠物', 'index.html', '存档', 'electron'],
};

function detectTopics(fileChanges, shellCmds) {
  const topicScores = {};
  const allText = [...fileChanges, ...shellCmds].join(' ').toLowerCase();

  for (const [topic, keywords] of Object.entries(TOPIC_KEYWORDS)) {
    let score = 0;
    for (const kw of keywords) {
      if (allText.includes(kw.toLowerCase())) score++;
    }
    if (score > 0) topicScores[topic] = score;
  }

  return Object.entries(topicScores)
    .sort((a, b) => b[1] - a[1])
    .map(([topic]) => topic);
}

// ── 5. 判断是否有实质产出 ──
function hasSubstance(fileChanges) {
  if (fileChanges.length > 0) return true;
  return false; // 没有文件改动 = 无实质产出
}

// ── 6. 生成 session 摘要 ──
function generateSummary(fileChanges, shellCmds, topics) {
  const lines = [];
  lines.push('## 事件');
  lines.push('');

  if (topics.length === 0) {
    lines.push('- （无实质产出，本次会话未蒸馏）');
    lines.push('');
    return lines.join('\n');
  }

  for (const topic of topics) {
    lines.push(`### ${topic}`);
    lines.push('');

    if (topic === '观澄' && fileChanges.length > 0) {
      lines.push(`- 文件改动：${fileChanges.slice(0, 10).join(', ')}`);
    }
    if (shellCmds.length > 0) {
      lines.push(`- 执行命令：${shellCmds.slice(0, 5).join(', ')}`);
    }

    lines.push('');
  }

  lines.push('## 决策');
  lines.push('');
  lines.push('- （无新架构决策）');
  lines.push('');
  lines.push('## 待蒸馏');
  lines.push('');
  lines.push('- [ ] 待确认是否需要晋升长期记忆');
  lines.push('');

  return lines.join('\n');
}

// ── 7. 晋升到长期记忆 ──
function promoteToLongTerm(topics) {
  const promoted = [];

  // 可扩展：检查各长期文件是否需要更新
  // 当前阶段：只有明确的新方向才晋升（Python 学习等）
  // 具体晋升逻辑后续完善

  return promoted;
}

// ── 8. 主流程 ──
function distill() {
  const sid = getCurrentSessionId();
  if (!sid) {
    console.error('[distill] 无法获取 sessionId，跳过蒸馏');
    return false;
  }

  console.log(`[distill] Session: ${sid.slice(0, 8)}...`);

  // 读取数据
  const fileChanges = readFileChanges();
  const shellCmds = readShellCommands();

  console.log(`[distill] 文件改动: ${fileChanges.length}, Shell 快照: ${shellCmds.length}`);

  // 判断是否有实质产出
  if (!hasSubstance(fileChanges)) {
    console.log('[distill] 无实质产出，跳过');
    cleanupPending();
    return true;
  }

  // 检测主题
  const topics = detectTopics(fileChanges, shellCmds);
  console.log(`[distill] 检测到主题: ${topics.join(', ') || '无'}`);

  // 生成摘要
  const summary = generateSummary(fileChanges, shellCmds, topics);

  // 写入 dynamic/sessions/{date}.md
  const date = today();
  const sessionFile = path.join(DYNAMIC_SESSIONS, `${date}.md`);

  let finalContent;
  if (fs.existsSync(sessionFile)) {
    const existing = safeRead(sessionFile) || '';
    if (existing.includes(`Session: ${sid.slice(0, 8)}`)) {
      console.log('[distill] 本次 session 已存在，跳过写入');
      cleanupPending();
      return true;
    }
    finalContent = existing + '\n\n---\n\n' + summary;
  } else {
    finalContent = `---
name: session-${date}
description: ${date} 会话记录
metadata:
  type: dynamic
  layer: sessions
  updated: ${date}
---

# 会话 ${date}

## 背景

${now()} 自动蒸馏（hook 触发）。

---

${summary}`;
  }

  if (!safeWrite(sessionFile, finalContent)) {
    console.error('[distill] 写入 session 文件失败');
    return false;
  }
  console.log(`[distill] 已写入: ${sessionFile}`);

  // 晋升长期记忆
  const promoted = promoteToLongTerm(topics);
  if (promoted.length > 0) {
    console.log(`[distill] 晋升长期: ${promoted.join(', ')}`);
  }

  // 更新蒸馏日志
  updateDistillLog(date, topics, fileChanges.length, shellCmds.length, promoted);

  // 清理标记
  cleanupPending();
  console.log('[distill] ✅ 蒸馏完成');
  return true;
}

// ── 9. 更新蒸馏日志 ──
function updateDistillLog(date, topics, fileCount, shellCount, promoted) {
  const content = safeRead(DISTILL_LOG) || '';
  const timestamp = now();
  const topicStr = topics.length > 0 ? topics.join('+') : '闲聊';

  const entry = `
- [${timestamp}] auto | ${now()} | ${date}
  内容：自动蒸馏。文件改动 ${fileCount} 个，Shell 快照 ${shellCount} 个。主题：${topicStr}
  已更新：dynamic/sessions/${date}.md${promoted.length > 0 ? `, ${promoted.join(', ')}` : ''}
  元数据：session_length=auto / topic=${topicStr} / user_decision=auto
`;

  if (content.includes(`| ${date}`)) {
    console.log('[distill] 蒸馏日志今日已有记录，跳过');
    return;
  }

  const updated = content.replace(/\n---\s*$/, entry + '\n---\n');
  safeWrite(DISTILL_LOG, updated);
  console.log('[distill] 蒸馏日志已更新');
}

// ── 清理 .distill-pending ──
function cleanupPending() {
  try { fs.rmSync(DISTILL_PENDING, { force: true }); } catch (e) { /* ignore */ }
}

// ── 执行 ──
const result = distill();
process.exit(result ? 0 : 1);
