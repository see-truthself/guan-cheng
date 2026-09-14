require('./lib/env.js');
const express = require('express');
const path = require('path');
const fs = require('fs');
const { loadConfidant } = require('./services/identity.js');
const mcp = require('./lib/harness/mcp.js');
const lifeLoop = require('./lib/life-loop.js');
const taskQueue = require('./lib/task-queue.js');
const chatRouter = require('./routes/chat.js');
const voiceRouter = require('./routes/voice.js');
const memoryRouter = require('./routes/memory.js');
const miscRouter = require('./routes/misc.js');

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/favicon.ico', (req, res) => res.status(204).end());

// 核心身份
const confidant = loadConfidant();
if (confidant) console.log('核心身份已加载:', confidant?.name || '观澄');

// ===== 路由挂载 =====
app.use('/api/chat', chatRouter);
app.use('/api/voice', voiceRouter);
app.use('/api/knowledge', memoryRouter);
app.use('/api', miscRouter);

// ===== 启动 =====
const PORT = process.env.PORT || 3000;

async function startServer(port) {
  // MCP 服务器连接（stdio 子进程）：失败只跳过自己，不阻塞启动超过连接超时
  try {
    const mc = await mcp.loadMcpTools();
    if (mc.tools > 0) console.log(`MCP: ${mc.servers} 个服务器 / ${mc.tools} 个工具已挂载`);
  } catch (e) { console.warn('MCP 加载跳过:', e.message); }

  // Loop B 生命循环（V7.1）：心跳 1min + 巡检 30min——观澄不再只在消息到达时醒来
  try { lifeLoop.start(); } catch (e) { console.warn('Loop B 启动跳过:', e.message); }

  // 崩溃遗留的 running 任务复位 pending（防悬死，V7.2 的 C 独占状态流转）
  try { const r = taskQueue.recoverRunning(); if (r.recovered) console.log(`[队列] 复位悬死任务 ${r.recovered} 个`); }
  catch (e) { console.warn('队列恢复跳过:', e.message); }

  return new Promise((resolve, reject) => {
    const server = app.listen(port, () => {
      console.log(`观澄已启动 http://localhost:${port}`);
      const llmProvider = process.env.OPENAI_BASE_URL ? '云端 (StepFun)' : 'Ollama (本地)';
      console.log('LLM:', llmProvider, '-', process.env.OPENAI_MODEL || process.env.OLLAMA_MODEL || 'qwen2.5:3b');
      resolve(server);
    });
    server.on('error', reject);
  });
}

if (require.main === module) {
  startServer(PORT).catch(err => {
    console.error('启动失败:', err.message);
    process.exit(1);
  });
}

module.exports = { app, startServer };
