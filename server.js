require('dotenv').config({ path: ['.env.local', '.env'] });
const express = require('express');
const OpenAI = require('openai');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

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

// ===== LLM 客户端（StepFun / Ollama / OpenAI 兼容）=====
const STEPFUN_KEY = process.env.OPENAI_API_KEY && !process.env.OPENAI_API_KEY.startsWith('ollama')
  ? process.env.OPENAI_API_KEY
  : null;

const client = new OpenAI({
  baseURL: process.env.OPENAI_BASE_URL || 'http://localhost:11434/v1',
  apiKey: STEPFUN_KEY || process.env.OPENAI_API_KEY || 'ollama',
});

const STEPFUN_ASR_KEY = STEPFUN_KEY;
const STEPFUN_ASR_MODEL = process.env.STEPFUN_ASR_MODEL || 'stepaudio-2.5-asr-stream';
// TTS 用 Python 3.12（有 dashscope），避开 hermes venv
const TTS_PYTHON = process.env.PYTHON_PATH || 'C:\\Users\\ZhuanZ\\AppData\\Local\\Programs\\Python\\Python312\\python.exe';

// ===== System Prompt（极简版）=====
function buildSystemPrompt() {
  const core = confidant?.core || {};
  const l3 = confidant?.layers?.l3_essence?.content || '';

  return `${core.essence || '观澄是一个存在。'}

${core.nature || ''}

${l3 ? '【分寸红线】\n' + l3 : ''}

用简洁、自然的中文说话。像朋友聊天，不像客服。`;
}

// ===== /api/asr（StepFun ASR — 前端发 base64 JSON）=====
app.post('/api/asr', async (req, res) => {
  if (!STEPFUN_ASR_KEY) {
    return res.status(503).json({ error: 'ASR 未配置' });
  }

  try {
    const { audio, mimeType = 'audio/webm' } = req.body;
    if (!audio || typeof audio !== 'string') {
      return res.status(400).json({ error: '缺少音频数据' });
    }

    const buffer = Buffer.from(audio, 'base64');
    console.log(`ASR 收到: ${buffer.length} bytes`);

    // 转发给 StepFun（用原生 FormData）
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mimeType }), 'audio.webm');
    form.append('model', STEPFUN_ASR_MODEL);

    const response = await fetch('https://api.stepfun.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { 'Authorization': STEPFUN_ASR_KEY },
      body: form,
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error('ASR API 错误:', response.status, errText);
      return res.status(502).json({ error: `ASR 服务错误: ${response.status}` });
    }

    const result = await response.json();
    const text = result.text || result.data?.text || '';
    console.log(`ASR 结果: "${text}"`);
    res.json({ text });
  } catch (err) {
    console.error('ASR 失败:', err.message);
    res.status(500).json({ error: 'ASR 处理失败' });
  }
});

// ===== /api/chat（SSE 流式）=====
app.post('/api/chat', async (req, res) => {
  const { messages = [] } = req.body;

  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: '请提供 messages 数组' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  try {
    const systemMessage = { role: 'system', content: buildSystemPrompt() };
    const chatMessages = [systemMessage, ...messages.slice(-20)];

    const stream = await client.chat.completions.create({
      model: process.env.OPENAI_MODEL || process.env.OLLAMA_MODEL || 'qwen2.5:3b',
      messages: chatMessages,
      stream: true,
      temperature: 0.8,
      max_tokens: 2000,
    });

    for await (const chunk of stream) {
      const content = chunk.choices[0]?.delta?.content || '';
      if (content) {
        res.write(`data: ${JSON.stringify({ type: 'text', content })}\n\n`);
      }
    }

    res.write('data: [DONE]\n\n');
    res.end();
  } catch (err) {
    console.error('Chat error:', err.message);
    res.write(`data: ${JSON.stringify({ type: 'error', content: '墨迹暂时散了，稍后再试。' })}\n\n`);
    res.end();
  }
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
