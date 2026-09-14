/**
 * scripts/asr-probe.js — ASR 链路诊断/回归脚本
 *
 * 用观澄自己的 TTS 合成已知文本 → 喂 ASR → 比对识别结果（TTS→ASR 闭环）。
 * 不需要真人录音，即可二分定位断点：上游契约 / 本地转码 / 前端录音。
 *
 * 用法（在项目根目录）：
 *   node scripts/asr-probe.js --text "观澄你好，今天天气不错" --mode direct   # 直连 StepFun 上游
 *   node scripts/asr-probe.js --text "观澄你好，今天天气不错" --mode local    # 打本地 /api/voice/asr
 *
 * direct 模式：TTS MP3 → ffmpeg 转 16k pcm_s16le → 按官方契约 POST StepFun。
 *   （只测上游 + key + 契约，不经过 routes/voice.js）
 * local 模式：TTS MP3 原样 base64 → POST 本地 /api/voice/asr。
 *   （顺带验证本地 ffmpeg 转码段，因为 routes/voice.js 内部会再转一次 pcm）
 *
 * 输出全量：HTTP 状态码、每一行 SSE、最终识别文本。报错不吞。
 */

const path = require('path');
const { spawn } = require('child_process');

require('dotenv').config({
  path: [
    path.resolve(__dirname, '..', '.env.local'),
    path.resolve(__dirname, '..', '.env'),
  ],
});

const { resolve: resolveFfmpeg } = require('../services/ffmpeg.js');

const ROOT = path.resolve(__dirname, '..');
const TTS_SCRIPT = path.join(ROOT, 'scripts', 'tts-synthesize.py');
const TTS_PYTHON = process.env.PYTHON_PATH || process.env.TTS_PYTHON || 'python3';
const ASR_MODEL = process.env.STEPFUN_ASR_MODEL || 'stepaudio-2.5-asr';
const ASR_KEY =
  process.env.OPENAI_API_KEY && !process.env.OPENAI_API_KEY.startsWith('ollama')
    ? process.env.OPENAI_API_KEY
    : null;
const ASR_URL = 'https://api.stepfun.com/v1/audio/asr/sse';
const LOCAL_URL = `http://127.0.0.1:${process.env.PORT || 3000}/api/voice/asr`;

// ===== 参数解析 =====
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) {
    args[a.slice(2)] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : true;
  }
}
const text = args.text || '观澄你好，今天天气不错';
const mode = args.mode === 'local' ? 'local' : 'direct';

// ===== 工具 =====
function run(cmd, argv, { input } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, argv, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [], err = [];
    p.stdout.on('data', c => out.push(c));
    p.stderr.on('data', c => err.push(c));
    p.on('error', reject);
    p.on('close', code => {
      if (code !== 0) return reject(new Error(`${cmd} 退出码 ${code}: ${Buffer.concat(err).toString().slice(-300)}`));
      resolve(Buffer.concat(out));
    });
    if (input) p.stdin.write(input);
    p.stdin.end();
  });
}

// ===== Step 1: TTS 合成已知文本 =====
async function synthesize(text) {
  console.log(`[1] TTS 合成: "${text}" ...`);
  const mp3 = await run(TTS_PYTHON, [TTS_SCRIPT, text]);
  if (!mp3 || mp3.length < 100) throw new Error(`TTS 产物异常（${mp3?.length ?? 0} bytes）`);
  console.log(`    得到 MP3 ${mp3.length} bytes`);
  return mp3;
}

// ===== Step 2: direct 模式转 PCM / local 模式直接用 MP3 =====
async function prepareAudio(mp3) {
  if (mode === 'local') {
    console.log(`[2] local 模式：MP3 原样 base64（本地 /api/voice/asr 内部会转 pcm）`);
    return { base64: mp3.toString('base64'), mimeType: 'audio/mpeg' };
  }
  console.log('[2] ffmpeg: MP3 → pcm_s16le 16k 单声道 ...');
  const FFMPEG = resolveFfmpeg();
  const pcm = await run(FFMPEG, [
    '-i', 'pipe:0', '-f', 's16le', '-acodec', 'pcm_s16le',
    '-ar', '16000', '-ac', '1', '-y', 'pipe:1',
  ], { input: mp3 });
  console.log(`    得到 PCM ${pcm.length} bytes（${(pcm.length / 16000 / 2).toFixed(2)} 秒）`);
  if (pcm.length < 3200) throw new Error('PCM 过短，TTS 音频可能为空');
  return { base64: pcm.toString('base64'), mimeType: 'audio/pcm' };
}

// ===== Step 3: 发 ASR 请求 =====
async function callAsr(base64Audio) {
  let res, body;
  if (mode === 'direct') {
    if (!ASR_KEY) throw new Error('没有 ASR key（OPENAI_API_KEY 未设置或为 ollama 前缀）');
    console.log(`[3] POST ${ASR_URL}`);
    body = {
      audio: {
        data: base64Audio,
        input: {
          transcription: { model: ASR_MODEL, language: 'zh', enable_itn: true },
          format: { type: 'pcm', codec: 'pcm_s16le', rate: 16000, bits: 16, channel: 1 },
        },
      },
    };
    res = await fetch(ASR_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${ASR_KEY}`,
        'Content-Type': 'application/json',
        'Accept': 'text/event-stream',
      },
      body: JSON.stringify(body),
    });
  } else {
    console.log(`[3] POST ${LOCAL_URL}`);
    res = await fetch(LOCAL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio: base64Audio, mimeType: 'audio/mpeg' }),
    });
  }
  console.log(`    HTTP ${res.status} ${res.statusText}`);
  return { res, raw: await res.text() };
}

// ===== Step 4: 解析并全量打印 =====
function parseResponse(res, raw) {
  console.log('\n[4] 原始响应:');
  console.log('─'.repeat(60));
  console.log(raw.trim() || '(空)');
  console.log('─'.repeat(60));

  let fullText = '';
  let errors = [];

  // local 模式：/api/voice/asr 返回 JSON { text }
  if (raw.trim().startsWith('{')) {
    try {
      const json = JSON.parse(raw.trim());
      if (json.error) errors.push(json.error);
      else fullText = json.text || '';
    } catch (e) { errors.push('JSON 解析失败'); }
  } else {
    // direct 模式：StepFun SSE 流
    const lines = raw.split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('data:')) continue;
      const data = trimmed.slice(5).trim();
      if (data === '[DONE]') break;
      try {
        const json = JSON.parse(data);
        if (json.type === 'error') errors.push(json.message || JSON.stringify(json));
        else if (json.type === 'transcript.text.delta') fullText += json.delta || '';
        else if (json.type === 'transcript.text.done') fullText = json.text || fullText;
      } catch (e) { /* 非 JSON 行，忽略 */ }
    }
  }

  if (!res.ok) errors.push(`HTTP ${res.status}`);
  if (errors.length) {
    console.log(`\n❌ 上游报错: ${errors.join(' | ')}`);
    return { ok: false, text: fullText, errors };
  }
  return { ok: true, text: fullText, errors };
}

// ===== 主流程 =====
(async () => {
  try {
    console.log(`=== ASR 探针（mode=${mode}, model=${ASR_MODEL}）===\n`);
    const mp3 = await synthesize(text);
    const { base64, mimeType } = await prepareAudio(mp3);
    const { res, raw } = await callAsr(base64);
    const result = parseResponse(res, raw);

    console.log('\n[5] 判定:');
    if (result.ok) {
      const hit = result.text.includes(text.replace(/[，。！？、\s]/g, ''));
      console.log(`    识别文本: "${result.text}"`);
      console.log(`    闭环命中: ${hit ? '✅ 一致' : '⚠️ 与输入不完全一致（听写偏差或 TTS 发音问题）'}`);
    } else {
      console.log('    链路不通，报错已在上方全量打印');
    }
    process.exit(result.ok ? 0 : 1);
  } catch (err) {
    console.error(`\n💥 探针执行失败: ${err.message}`);
    process.exit(2);
  }
})();
