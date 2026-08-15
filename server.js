require('dotenv').config({ path: ['.env.local', '.env'] });
const express = require('express');
const OpenAI = require('openai');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { fileTypeFromBuffer } = require('file-type');
const obsidianRetrieval = require('./lib/obsidian-retrieval.js');
const Agent = require('./lib/agent.js');

const app = express();

// 解析 ffmpeg 绝对路径，避免 Windows 下 spawn 找不到 WinGet Links
let FFMPEG_PATH = 'ffmpeg';
try {
  const { execSync } = require('child_process');
  const where = execSync('where ffmpeg', { encoding: 'utf8' }).split('\n')[0].trim();
  if (where && fs.existsSync(where)) FFMPEG_PATH = where;
} catch (e) { /* fallback to PATH */ }
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// 静默忽略 favicon 请求，避免 404 刷屏
app.get('/favicon.ico', (req, res) => res.status(204).end());

// ===== 加载核心身份 =====
const CONFIDANT_PATH = path.join(__dirname, 'data', 'confidant.json');
let confidant = null;
try {
  confidant = JSON.parse(fs.readFileSync(CONFIDANT_PATH, 'utf-8'));
  console.log('核心身份已加载:', confidant?.name || '观澄');
} catch (e) {
  console.warn('confidant.json 未找到，使用默认');
  confidant = {
    core: { essence: '观澄是一个存在，是观澄的伙伴。', nature: '可以陪他做任何事情。' },
    layers: { l3_essence: { content: '- 可以怼、抬杠、岔开话题。好朋友怎么聊就怎么聊' } }
  };
}

// ===== LLM 客户端（共用 lib/llm.js）=====
const { client, MODEL } = require('./lib/llm.js');
const STEPFUN_ASR_KEY = process.env.OPENAI_API_KEY && !process.env.OPENAI_API_KEY.startsWith('ollama')
  ? process.env.OPENAI_API_KEY
  : null;
const STEPFUN_ASR_MODEL = process.env.STEPFUN_ASR_MODEL || 'stepaudio-2.5-asr';
// TTS 优先用环境变量，fallback 到 python/python3
const TTS_PYTHON =
  process.env.PYTHON_PATH ||
  process.env.TTS_PYTHON ||
  'python3';

const memory = require('./lib/memory/index.js');
const state = require('./lib/state.js');
const { preLlmCheck } = require('./lib/preLlmCheck.js');
const session = require('./lib/session.js');
const DATA_DIR = path.join(__dirname, 'data');

// ===== System Prompt（六层分层版）=====
function buildSystemPrompt(emotionBlock, timeBlock, stateBlock, userQuery = '', l4Block = '') {
  const layers = confidant?.layers || {};
  const l0 = layers.l0_essence?.content || '观澄是一个存在。';
  const l1 = layers.l1_nature?.content || '';
  const l2 = layers.l2_persona?.content || '';
  const l3 = emotionBlock || layers.l3_emotion?.content || '';
  const l3_5 = stateBlock || '';
  const l4 = timeBlock || layers.l4_time?.content || '';
  const l5 = layers.l5_discipline?.content || '';
  const l6 = layers.l6_boundary?.content || '';
  const memCtx = memory.recall(DATA_DIR, userQuery, { maxChars: 1200, l3Limit: 10 });
  const warmUp = session.getWarmUpContext(5);

  const parts = [l0, l1, l2, l3, l3_5, l4, l5, l6, memCtx, warmUp, l4Block].filter(Boolean);
  return parts.join('\n\n');
}

// ===== /api/asr（StepFun ASR — 官方格式: JSON + pcm_s16le + SSE）=====
app.post('/api/asr', async (req, res) => {
  if (!STEPFUN_ASR_KEY) {
    return res.status(503).json({ error: 'ASR 未配置' });
  }

  try {
    const { audio, mimeType = 'audio/webm' } = req.body;
    if (!audio || typeof audio !== 'string') {
      return res.status(400).json({ error: '缺少音频数据' });
    }

    const inputBuffer = Buffer.from(audio, 'base64');
    console.log(`ASR 收到: ${inputBuffer.length} bytes, mimeType=${mimeType}`);

    // 用 ffmpeg 转成 pcm_s16le, 16kHz, 单声道（StepFun 官方要求）
    const pcmBuffer = await new Promise((resolve, reject) => {
      const chunks = [];
      const ffmpeg = spawn(FFMPEG_PATH, [
        '-i', 'pipe:0',
        '-f', 's16le',
        '-acodec', 'pcm_s16le',
        '-ar', '16000',
        '-ac', '1',
        '-y',
        'pipe:1',
      ]);
      ffmpeg.stdout.on('data', (chunk) => chunks.push(chunk));
      ffmpeg.stderr.on('data', (chunk) => console.log(`FFMPEG: ${chunk.toString().slice(-200)}`));
      ffmpeg.on('error', reject);
      ffmpeg.on('close', (code) => {
        if (code !== 0) return reject(new Error(`ffmpeg exited with ${code}`));
        resolve(Buffer.concat(chunks));
      });
      ffmpeg.stdin.write(inputBuffer);
      ffmpeg.stdin.end();
    });

    console.log(`ASR 转码完成: ${pcmBuffer.length} bytes pcm_s16le`);

    // 构造官方 JSON 请求体
    const base64Pcm = pcmBuffer.toString('base64');
    const requestBody = {
      audio: {
        data: base64Pcm,
        input: {
          transcription: {
            model: STEPFUN_ASR_MODEL,
            language: 'zh',
            enable_itn: true,
          },
          format: {
            type: 'pcm',
            codec: 'pcm_s16le',
            rate: 16000,
            bits: 16,
            channel: 1,
          },
        },
      },
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);

    let response;
    try {
      response = await fetch('https://api.stepfun.com/v1/audio/asr/sse', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${STEPFUN_ASR_KEY}`,
          'Content-Type': 'application/json',
          'Accept': 'text/event-stream',
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      console.error('ASR API 错误:', response.status, errText.slice(0, 500));
      const detail = errText ? `ASR 服务错误: ${response.status} — ${errText.slice(0, 200)}` : `ASR 服务错误: ${response.status}`;
      return res.status(502).json({ error: detail });
    }

    // 读取 SSE 流
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let fullText = '';
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (data === '[DONE]') continue;
        try {
          const json = JSON.parse(data);
          const delta = json?.transcript?.text?.delta;
          if (delta) fullText += delta;
        } catch (e) { /* skip non-JSON lines */ }
      }
    }

    console.log(`ASR 结果: "${fullText}"`);
    res.json({ text: fullText });
  } catch (err) {
    console.error('ASR 失败:', err.message);
    res.status(500).json({ error: 'ASR 处理失败', detail: err.message });
  }
});

// ===== 共享：SSE 流式发送辅助 =====
function sseText(res, text) {
  res.write(`data: ${JSON.stringify({ type: 'text', content: text })}\n\n`);
}
function sseEvent(res, event) {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}
function sseError(res, msg) {
  res.write(`data: ${JSON.stringify({ type: 'error', content: msg })}\n\n`);
}
function sseDone(res) {
  res.write('data: [DONE]\n\n');
  res.end();
}

// ===== 共享：对话后处理（状态更新 + 记忆 + 会话持久化） =====
async function postRound(res, { currentState, userText, fullResponse, skipL3, useAgent }) {
  if (fullResponse) {
    state.updateState(currentState, userText, fullResponse);
    state.saveState(currentState);
  }

  if (fullResponse && !skipL3) {
    try {
      if (useAgent) {
        memory.recordTurn(DATA_DIR, { type: 'conversation', role: 'assistant', content: fullResponse });
      } else {
        memory.addL3(DATA_DIR, 'assistant', fullResponse);
      }
    } catch (e) { console.error('助手记忆写入失败:', e.message); }
  }

  if (userText || fullResponse) {
    try { session.saveSessionTurn({ user: userText, assistant: fullResponse }); }
    catch (e) { console.error('会话保存失败:', e.message); }
  }
}

// ===== /api/chat（SSE 流式）=====
app.post('/api/chat', async (req, res) => {
  const { messages = [], skipL3 = false, useAgent = false } = req.body;

  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: '请提供 messages 数组' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const lastUser = [...messages].reverse().find(m => m.role === 'user');
  const userText = lastUser?.content || '';

  // Pre-LLM 前置检查
  const check = preLlmCheck(userText);
  if (check.skipLlm) {
    sseText(res, check.reply);
    return sseDone(res);
  }

  const currentState = state.loadState();
  const stateBlock = state.formatStateBlock(currentState);

  // 实时检索 Obsidian L4
  const l4Context = obsidianRetrieval.retrieve(userText, 1);
  const l4Block = l4Context ? `【你的思考记录】\n${l4Context}` : '';

  // 持久化用户消息
  if (userText && !skipL3) {
    try {
      if (useAgent) {
        memory.recordTurn(DATA_DIR, { type: 'conversation', role: 'user', content: userText });
      } else {
        memory.addL3(DATA_DIR, 'user', userText);
      }
    } catch (e) { console.error('用户记忆写入失败:', e.message); }
  }

  let fullResponse = '';
  let sentenceBuffer = '';

  try {
    if (useAgent) {
      // ── Agent 模式 ──
      const baseSystem = buildSystemPrompt('', '', stateBlock, userText, l4Block);
      const cleanSystem = baseSystem.replace(/不要输出工具调用标记[^\n]*\n?/g, '');

      const agent = new Agent({
        dataDir: null,
        buildSystem: () => cleanSystem,
        allowedTools: ['knowledge'],
      });

      fullResponse = await agent.turn(messages.slice(-20), {
        onToken: (token) => {
          sentenceBuffer += token;
          if (/[。！？；…\n]/.test(token)) {
            if (sentenceBuffer.trim()) {
              sseText(res, sentenceBuffer);
              sentenceBuffer = '';
            }
          }
        },
        onToolCall: ({ name, input }) => {
          if (sentenceBuffer.trim()) { sseText(res, sentenceBuffer); sentenceBuffer = ''; }
          sseEvent(res, { type: 'tool', name, input });
        },
        onToolResult: ({ name, sources }) => {
          if (name === 'knowledge') {
            sseEvent(res, { type: 'knowledge', sources });
          }
        },
      });

      // ── 非 Agent 模式：直接流式 ──
    } else {
      const systemMessage = { role: 'system', content: buildSystemPrompt('', '', stateBlock, userText, l4Block) };
      const chatMessages = [systemMessage, ...messages.slice(-20)];

      const stream = await client.chat.completions.create({
        model: MODEL,
        messages: chatMessages,
        stream: true,
        temperature: 0.8,
        max_tokens: 2000,
      });

      for await (const chunk of stream) {
        const content = chunk.choices[0]?.delta?.content || '';
        if (content) {
          fullResponse += content;
          sentenceBuffer += content;
          if (/[。！？；…\n]/.test(content)) {
            if (sentenceBuffer.trim()) {
              sseText(res, sentenceBuffer);
              sentenceBuffer = '';
            }
          }
        }
      }
    }

    // flush 剩余
    if (sentenceBuffer.trim()) {
      sseText(res, sentenceBuffer);
    }
  } catch (err) {
    console.error('Chat error:', err.message);
    sseError(res, '墨迹暂时散了，稍后再试。');
    sseDone(res);
    return;
  }

  // 共享后处理
  await postRound(res, { currentState, userText, fullResponse, skipL3, useAgent });

  sseDone(res);
});

// ===== DashScope TTS =====
const TTS_SCRIPT = path.join(__dirname, 'scripts', 'tts-synthesize.py');
const DASHSCOPE_API_KEY = process.env.DASHSCOPE_API_KEY;
const DASHSCOPE_TTS_VOICE = process.env.DASHSCOPE_TTS_VOICE;

app.post('/api/dashscope-tts', async (req, res) => {
  const { text } = req.body;
  if (!text || typeof text !== 'string') {
    return res.status(400).json({ error: '请提供 text' });
  }
  if (!DASHSCOPE_API_KEY || !DASHSCOPE_TTS_VOICE) {
    return res.status(503).json({ error: 'DashScope 未配置' });
  }

  try {
    const cleanText = text.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim();
    if (!cleanText || cleanText.length < 2) {
      return res.status(204).send();
    }

    console.log(`TTS: "${cleanText.slice(0, 40)}..."`);

    const args = [TTS_SCRIPT, cleanText.slice(0, 1000)];
    const audioBuffer = await new Promise((resolve, reject) => {
      const py = spawn(TTS_PYTHON, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const chunks = [];
      py.stdout.on('data', c => chunks.push(c));
      let err = '';
      py.stderr.on('data', c => err += c.toString());
      py.on('close', code => {
        if (code !== 0) {
          try { const e = JSON.parse(err); return reject(new Error(e.error)); } catch {}
          return reject(new Error(err || `Python exit ${code}`));
        }
        resolve(Buffer.concat(chunks));
      });
      py.on('error', reject);
    });

    if (!audioBuffer || audioBuffer.length < 100) {
      return res.status(204).send();
    }

    console.log(`TTS OK: ${audioBuffer.length} bytes`);
    res.set('Content-Type', 'audio/mpeg');
    res.set('Content-Length', audioBuffer.length);
    res.send(audioBuffer);
  } catch (err) {
    console.error('TTS error:', err.message);
    res.status(500).json({ error: 'TTS 合成失败' });
  }
});

// ===== 健康检查 =====
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', name: confidant?.name || '观澄' });
});

// ===== 知己档案（前端加载用）=====
app.get('/api/confidant', (req, res) => {
  if (!confidant) return res.status(404).json({ error: '未配置' });
  res.json(confidant);
});

// ===== 历史消息 =====
app.get('/api/history', (req, res) => {
  try {
    const history = memory.getL3(DATA_DIR, 50);
    const messages = history.map(h => ({ role: h.role, content: h.content }));
    res.json(messages);
  } catch (e) {
    res.json([]);
  }
});

// ===== 启动 =====
const PORT = process.env.PORT || 3000;

async function startServer(port) {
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
