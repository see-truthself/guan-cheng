require('dotenv').config({ path: ['.env.local', '.env'] });
const express = require('express');
const OpenAI = require('openai');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { fileTypeFromBuffer } = require('file-type');
const obsidianRetrieval = require('./lib/obsidian-retrieval.js');
const Agent = require('./lib/agent.js');
const { buildPersonaPrompt } = require('./lib/persona.js');
const { classify, allowedToolsFor } = require('./lib/router.js');
const { stripMarkdownForSpeech } = require('./lib/speech.js');

const app = express();

// 解析 ffmpeg 绝对路径，避免 Windows 下 spawn 找不到 WinGet Links
let FFMPEG_PATH = 'ffmpeg';
try {
  const { execSync } = require('child_process');
  const where = execSync('where ffmpeg', { encoding: 'utf8' }).split('\n')[0].trim();
  if (where && fs.existsSync(where)) FFMPEG_PATH = where;
} catch (e) { /* 下面用已知路径兜底 */ }

// where 找不到时兜底：WinGet Links 等常见安装路径（见 docs/ops-notes.md）
if (FFMPEG_PATH === 'ffmpeg') {
  const candidates = [
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'),
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) { FFMPEG_PATH = c; break; }
  }
}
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

// ===== System Prompt（统一人格构造）=====
function buildSystemPrompt(emotionBlock, timeBlock, stateBlock, userQuery = '', l4Block = '') {
  return buildPersonaPrompt({
    projectRoot: __dirname,
    dataDir: DATA_DIR,
    mode: confidant?.currentMode || 'chat',
    userQuery,
    stateBlock,
    emotionBlock,
    timeBlock,
    l4Block,
    memoryBudget: 1200,
    l3Limit: 10,
  });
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

    // 空/过短音频直接拒绝，避免 ffmpeg 空转后兜底报 500
    if (inputBuffer.length < 2000) {
      return res.status(400).json({ error: '录音过短或为空，请重试' });
    }

    // 用 ffmpeg 转成 pcm_s16le, 16kHz, 单声道（StepFun 官方要求）
    const pcmBuffer = await new Promise((resolve, reject) => {
      const chunks = [];
      const ffmpeg = spawn(FFMPEG_PATH, [
        '-i', 'pipe:0',
        '-f', 's16le',
        '-acodec', 'pcm_s16le',
        '-ar', '16000',
        '-ac', '1',
        '-af', 'volume=2',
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

    console.log('ASR StepFun response status:', response.status);
    console.log('ASR StepFun response headers:', JSON.stringify([...response.headers.entries()]).slice(0, 300));

    // 先读完整响应体，确认返回格式
    const rawBody = await response.text();
    console.log('ASR StepFun raw body preview:', rawBody.slice(0, 500));

    // 如果返回的是 JSON 而不是 SSE，直接处理
    if (rawBody.trim().startsWith('{')) {
      console.log('ASR StepFun returned JSON, not SSE');
      let fullText = '';
      try {
        const json = JSON.parse(rawBody);
        console.log('ASR StepFun JSON keys:', Object.keys(json));
        fullText = json?.transcript?.text || json?.text || '';
      } catch (e) {
        console.error('ASR JSON parse error:', e.message);
      }
      console.log(`ASR 结果: "${fullText}"`);
      return res.json({ text: fullText });
    }

    // 如果是 SSE，重新构造流读取
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(rawBody));
        controller.close();
      }
    });

    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let fullText = '';
    let buffer = '';
    let chunkCount = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        console.log('ASR SSE stream closed, chunks:', chunkCount, 'fullText:', fullText);
        break;
      }
      chunkCount++;
      const chunkText = decoder.decode(value, { stream: true });
      console.log('ASR SSE chunk', chunkCount, 'len', chunkText.length, 'preview', chunkText.slice(0, 200));

      buffer += chunkText;
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (!trimmed.startsWith('data:')) {
          console.log('ASR SSE non-data line:', trimmed.slice(0, 200));
          continue;
        }
        const data = trimmed.slice(5).trim();
        if (data === '[DONE]') continue;
        console.log('ASR SSE raw:', data.slice(0, 300));
        try {
          const json = JSON.parse(data);
          if (json?.type === 'transcript.text.delta') {
            const delta = json?.transcript?.text?.delta || json?.delta || '';
            if (delta) fullText += delta;
          } else if (json?.type === 'transcript.text.done') {
            const finalText = json?.text || '';
            if (finalText) fullText = finalText;
          }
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
    try { session.saveSessionTurn({ user: userText, assistant: fullResponse }, DATA_DIR); }
    catch (e) { console.error('会话保存失败:', e.message); }
  }
}

// ===== /api/chat（SSE 流式）=====
app.post('/api/chat', async (req, res) => {
  const { messages = [], skipL3 = false, useAgent = false, mode = 'chat', mood } = req.body;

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

  // 意图路由先行（L4 检索依赖它，Agent 路径也复用）
  const intent = classify(userText);

  // L4（Obsidian）只在意图挂载 knowledge 工具时检索，闲聊/情感不扫 vault（省时省 token）
  const wantsKnowledge = allowedToolsFor(intent).includes('knowledge');
  const l4Context = wantsKnowledge ? obsidianRetrieval.retrieve(userText, 1) : '';
  const l4Block = l4Context ? `【你的思考记录】\n${l4Context}` : '';

  // 语音模式：口语化约束，抑制 Markdown 与长篇（语音走非 Agent 路径）
  const voiceSuffix = mode === 'call'
    ? '\n\n【语音模式】你正在用语音跟对方说话：短句、口语化、自然，像打电话。不要用任何 Markdown（不要 #、**、列表、1.2.3 编号），三到五句内说完。'
    : '';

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
      const baseSystem = buildSystemPrompt('', '', stateBlock, userText, l4Block) + voiceSuffix;

      // 工具白名单：Web 壳不挂 shell（shell 属于终端壳）
      const allowedTools = allowedToolsFor(intent).filter(t => t !== 'shell');
      console.log(`[router] ${userText.slice(0, 24)} → ${intent} [${allowedTools.join(', ') || '无工具'}]`);

      const agent = new Agent({
        dataDir: null,
        buildSystem: () => baseSystem,
        allowedTools,
      });

      fullResponse = await agent.turn(messages.slice(-20), {
        onToken: (token) => {
          sentenceBuffer += token;
          // 流式分块不可控，无法预知句末后的下一个字符；分句粒度交给前端 extractSentences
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
      const systemMessage = { role: 'system', content: buildSystemPrompt('', '', stateBlock, userText, l4Block) + voiceSuffix };
      const chatMessages = [systemMessage, ...messages.slice(-20)];

      const stream = await client.chat.completions.create({
        model: MODEL,
        messages: chatMessages,
        stream: true,
        temperature: 0.8,
        max_tokens: mode === 'call' ? 1200 : 2000,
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
    const cleanText = stripMarkdownForSpeech(text);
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
