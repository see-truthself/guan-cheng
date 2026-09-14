/**
 * routes/chat.js — /api/chat 纯 HTTP/SSE 适配层（V7.1.5 P4 瘦身）
 *
 * 只做三件事：校验请求 → 把 runTurn 的输出事件适配成 SSE → 遥测落账 + [DONE]。
 * 编排逻辑（守门/心绪/节奏/神聚/路由/上下文/LLM/后处理）全在 lib/turn-service.js。
 */

const express = require('express');
const router = express.Router();
const tokenMeter = require('../lib/token-meter.js');
const { runTurn } = require('../lib/turn-service.js');

router.post('/', async (req, res) => {
  const { messages = [], skipL3 = false, useAgent = false, mode = 'chat', focusLock } = req.body;

  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: '请提供 messages 数组' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  // ===== V7.1.5 遥测：首字耗时（首个 SSE 字节即首字——含 silence/pause 等早期反馈，与用户感知一致）=====
  const t0 = Date.now();
  let firstByteMs = null;
  const _rawWrite = res.write.bind(res);
  res.write = (...args) => {
    if (firstByteMs === null) firstByteMs = Date.now() - t0;
    return _rawWrite(...args);
  };

  // 输出适配：turn-service 的 emit 事件 → SSE 帧（wire 格式与拆分前逐字节一致）
  const emit = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);

  let metrics;
  try {
    metrics = await runTurn({ messages, skipL3, useAgent, mode, focusLock, emit });
  } catch (err) {
    // runTurn 内部已兜住 LLM 错误；这里是适配层防御，正常不会走到
    console.error('Chat error:', err && err.message);
    metrics = { path: 'error', llmFailed: true };
    try { emit({ type: 'error', content: '墨迹暂时散了，稍后再试。' }); } catch (e) { /* 连接已断 */ }
  }

  try {
    tokenMeter.recordTurnMetrics({ ...metrics, ttftMs: firstByteMs, totalMs: Date.now() - t0 });
  } catch (e) { /* 观测失败不影响对话 */ }

  res.write('data: [DONE]\n\n');
  res.end();
});

module.exports = router;
