/**
 * routes/voice.js — 语音路由：/api/voice/asr + /api/voice/dashscope-tts
 *
 * 职责：语音输入识别 + 语音合成输出
 */

const express = require('express');
const router = express.Router();
const { spawn } = require('child_process');
const { fileTypeFromBuffer } = require('file-type');
const { stripMarkdownForSpeech } = require('../lib/speech.js');
const { resolve: resolveFfmpeg } = require('../services/ffmpeg.js');

const TTS_SCRIPT = require('path').join(__dirname, '..', 'scripts', 'tts-synthesize.py');
const DASHSCOPE_API_KEY = process.env.DASHSCOPE_API_KEY;
const DASHSCOPE_TTS_VOICE = process.env.DASHSCOPE_TTS_VOICE;
const TTS_PYTHON = process.env.PYTHON_PATH || process.env.TTS_PYTHON || 'python3';
// ASR key：优先专用变量 STEPFUN_ASR_KEY，fallback 到 LLM 同款 key
// （StepFun 要求控制台 Normal 等级 key，Plan 订阅 key 会静默 4xx）
const STEPFUN_ASR_KEY = process.env.STEPFUN_ASR_KEY ||
  (process.env.OPENAI_API_KEY && !process.env.OPENAI_API_KEY.startsWith('ollama')
    ? process.env.OPENAI_API_KEY : null);
const STEPFUN_ASR_MODEL = process.env.STEPFUN_ASR_MODEL || 'stepaudio-2.5-asr';

// ===== /api/voice/asr =====

router.post('/asr', async (req, res) => {
  if (!STEPFUN_ASR_KEY) return res.status(503).json({ error: 'ASR 未配置' });

  try {
    console.log('ASR req.body:', JSON.stringify(req.body).slice(0, 200));
    const { pcm, audio, mimeType = 'audio/webm' } = req.body || {};
    console.log('ASR pcm:', pcm, 'audio:', audio);
    if (pcm && typeof pcm === 'string') {
      const raw = Buffer.from(pcm, 'base64');
      console.log(`ASR 透传 PCM: ${raw.length} bytes`);
      if (raw.length < 2000) return res.status(400).json({ error: 'PCM_DIAG_SHORT' });
      return sendASRToStepFun(req, res, pcm);
    }

    if (!audio || typeof audio !== 'string') return res.status(400).json({ error: '缺少音频数据' });
    const inputBuffer = Buffer.from(audio, 'base64');
    console.log(`ASR 收到: ${inputBuffer.length} bytes, mimeType=${mimeType}`);

    if (inputBuffer.length < 2000) return res.status(400).json({ error: '录音过短或为空，请重试' });

    const FFMPEG_PATH = resolveFfmpeg();
    const pcmBuffer = await new Promise((resolve, reject) => {
      const chunks = [];
      const ffmpeg = spawn(FFMPEG_PATH, [
        '-i', 'pipe:0', '-f', 's16le', '-acodec', 'pcm_s16le',
        '-ar', '16000', '-ac', '1', '-af', 'volume=2', '-y', 'pipe:1',
      ]);
      ffmpeg.stdout.on('data', c => chunks.push(c));
      ffmpeg.stderr.on('data', c => console.log(`FFMPEG: ${c.toString().slice(-200)}`));
      ffmpeg.on('error', reject);
      ffmpeg.on('close', code => {
        if (code !== 0) return reject(new Error(`ffmpeg exited ${code}`));
        resolve(Buffer.concat(chunks));
      });
      ffmpeg.stdin.write(inputBuffer);
      ffmpeg.stdin.end();
    });

    const base64Pcm = pcmBuffer.toString('base64');
    return sendASRToStepFun(req, res, base64Pcm);
  } catch (err) {
    console.error('ASR 失败:', err.message);
    res.status(500).json({ error: 'ASR 处理失败', detail: err.message });
  }
});

// ===== 诊断：/api/voice/asr-diag =====
// 直接接收 base64 PCM，跳过前端录音和 ffmpeg 转码，用于定位 StepFun 上游问题
// 注意：为避免 Express 5 路由匹配边界问题，使用独立短路径 /asr-diag
router.post('/asr-diag', async (req, res) => {
  if (!STEPFUN_ASR_KEY) return res.status(503).json({ error: 'ASR 未配置' });

  try {
    const { pcm, model = STEPFUN_ASR_MODEL } = req.body;
    if (!pcm || typeof pcm !== 'string') return res.status(400).json({ error: '缺少 pcm（base64）' });

    const raw = Buffer.from(pcm, 'base64');
    console.log(`ASR DEBUG 收到 PCM: ${raw.length} bytes, model=${model}`);

    if (raw.length < 2000) return res.status(400).json({ error: 'PCM 过短' });

    return sendASRToStepFun(req, res, pcm, model);
  } catch (err) {
    console.error('ASR DEBUG 失败:', err.message);
    res.status(500).json({ error: 'ASR DEBUG 失败', detail: err.message });
  }
});

// 共用：把 base64 PCM 发给 StepFun，打印完整请求/响应便于诊断
async function sendASRToStepFun(req, res, base64Pcm, model = STEPFUN_ASR_MODEL) {
  const requestBody = {
    audio: { data: base64Pcm, input: {
      transcription: { model, language: 'zh', enable_itn: true },
      format: { type: 'pcm', codec: 'pcm_s16le', rate: 16000, bits: 16, channel: 1 },
    }},
  };

  console.log('ASR 请求体:', JSON.stringify(requestBody).slice(0, 500));

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);

  let response;
  try {
    response = await fetch('https://api.stepfun.com/v1/audio/asr/sse', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${STEPFUN_ASR_KEY}`, 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });
  } finally { clearTimeout(timeout); }

  console.log(`ASR 上游状态: ${response.status} ${response.statusText}`);

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    console.log(`ASR 上游错误体: ${errText.slice(0, 500)}`);
    return res.status(502).json({ error: `ASR 服务错误: ${response.status}`, detail: errText.slice(0, 500), requestBodySnippet: requestBody });
  }

  const rawBody = await response.text();
  console.log(`ASR 上游原始响应（前500字）: ${rawBody.slice(0, 500)}`);

  // 官方契约：该端点永远返回 SSE（data: 行均为含 type 的 JSON，末尾 [DONE] 哨兵）
  // 事件三种：transcript.text.delta（顶层 delta 增量）、transcript.text.done（顶层 text 全文）、error（message 报错）
  const stream = new ReadableStream({
    start(ctrl) { ctrl.enqueue(new TextEncoder().encode(rawBody)); ctrl.close(); },
  });
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let fullText = '', buffer = '', events = [];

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
        events.push(json);
        if (json?.type === 'transcript.text.delta') {
          fullText += json?.delta || '';
        } else if (json?.type === 'transcript.text.done') {
          fullText = json?.text || fullText;
        } else if (json?.type === 'error') {
          console.error('ASR 上游错误:', json?.message || JSON.stringify(json));
          return res.status(502).json({ error: json?.message || 'ASR 服务错误', events, requestBodySnippet: requestBody });
        }
      } catch (e) { /* skip */ }
    }
  }

  console.log(`ASR 结果: "${fullText}"`);
  res.json({ text: fullText, events, requestBodySnippet: requestBody });
}

// ===== /api/voice/dashscope-tts =====

router.post('/dashscope-tts', async (req, res) => {
  const { text, rate, volume } = req.body;
  if (!text || typeof text !== 'string') return res.status(400).json({ error: '请提供 text' });
  if (!DASHSCOPE_API_KEY || !DASHSCOPE_TTS_VOICE) return res.status(503).json({ error: 'DashScope 未配置' });

  try {
    const cleanText = stripMarkdownForSpeech(text);
    if (!cleanText || cleanText.length < 2) return res.status(204).send();

    console.log(`TTS: "${cleanText.slice(0, 40)}..." rate=${rate} vol=${volume}`);

    const args = [TTS_SCRIPT, cleanText.slice(0, 1000)];
    if (rate != null) args.push('--rate', String(rate));
    if (volume != null) args.push('--volume', String(volume));

    const audioBuffer = await new Promise((resolve, reject) => {
      const py = spawn(TTS_PYTHON, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const chunks = [];
      py.stdout.on('data', c => chunks.push(c));
      let err = '';
      py.stderr.on('data', c => err += c.toString());
      py.on('close', code => {
        if (code !== 0) { try { const e = JSON.parse(err); return reject(new Error(e.error)); } catch {} return reject(new Error(err || `Python exit ${code}`)); }
        resolve(Buffer.concat(chunks));
      });
      py.on('error', reject);
    });

    if (!audioBuffer || audioBuffer.length < 100) return res.status(204).send();

    console.log(`TTS OK: ${audioBuffer.length} bytes`);
    res.set('Content-Type', 'audio/mpeg');
    res.set('Content-Length', audioBuffer.length);
    res.send(audioBuffer);
  } catch (err) {
    console.error('TTS error:', err.message);
    res.status(500).json({ error: 'TTS 合成失败' });
  }
});

module.exports = router;
