/**
 * scripts/test-asr-e2e.js — 语音链路端到端测试
 *
 * 流程：TTS 合成一段语音 → ffmpeg 转 16k s16le PCM → 送 /api/voice/asr-diag → 打印 ASR 响应
 * 用途：验证 ASR 上游契约（StepFun key 等级、请求体格式、SSE 解析）
 * 运行：node scripts/test-asr-e2e.js
 */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BASE = 'http://localhost:3000';
const TMP = os.tmpdir();

function post(pathname, body, isJson = true) {
  return new Promise((resolve, reject) => {
    const data = isJson ? JSON.stringify(body) : body;
    fetch(`${BASE}${pathname}`, {
      method: 'POST',
      headers: { 'Content-Type': isJson ? 'application/json' : 'audio/mpeg' },
      body: data,
    }).then(async res => {
      const buf = Buffer.from(await res.arrayBuffer());
      resolve({ status: res.status, body: buf });
    }).catch(reject);
  });
}

function ffmpegToPcm(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn('ffmpeg', [
      '-i', inputPath, '-f', 's16le', '-acodec', 'pcm_s16le',
      '-ar', '16000', '-ac', '1', '-y', outputPath,
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    ffmpeg.stderr.on('data', c => err += c.toString());
    ffmpeg.on('close', code => {
      if (code !== 0) return reject(new Error(`ffmpeg exited ${code}: ${err.slice(-300)}`));
      resolve();
    });
    ffmpeg.on('error', reject);
  });
}

async function main() {
  // 1. TTS 合成语音
  console.log('[1/3] TTS 合成语音...');
  const tts = await post('/api/voice/dashscope-tts', { text: '观澄，你好，这是一次语音链路测试。' });
  console.log(`  TTS status=${tts.status}, bytes=${tts.body.length}`);
  if (tts.status !== 200 || tts.body.length < 100) {
    console.error('  TTS 失败:', tts.body.toString('utf8').slice(0, 200));
    process.exit(1);
  }

  const mp3Path = path.join(TMP, 'guancheng-asr-test.mp3');
  const pcmPath = path.join(TMP, 'guancheng-asr-test.pcm');
  fs.writeFileSync(mp3Path, tts.body);

  // 2. 转 16k s16le PCM
  console.log('[2/3] ffmpeg 转 PCM...');
  await ffmpegToPcm(mp3Path, pcmPath);
  const pcm = fs.readFileSync(pcmPath);
  console.log(`  PCM bytes=${pcm.length}`);

  // 3. 送 ASR 诊断端点
  console.log('[3/3] 发送 ASR...');
  const r = await post('/api/voice/asr-diag', { pcm: pcm.toString('base64') });
  console.log(`  ASR status=${r.status}`);
  console.log('  响应:', r.body.toString('utf8').slice(0, 1500));

  fs.unlinkSync(mp3Path);
  fs.unlinkSync(pcmPath);
}

main().catch(err => {
  console.error('测试失败:', err.message);
  process.exit(1);
});
