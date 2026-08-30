require('dotenv').config({ path: ['.env.local', '.env'] });
const express = require('express');
const OpenAI = require('openai');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { fileTypeFromBuffer } = require('file-type');
const obsidianRetrieval = require('./lib/obsidian-retrieval.js');
const webSearch = require('./lib/web-search.js');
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
const projectState = require('./lib/project-state.js');
const flashIdeas = require('./lib/flash-ideas.js');
const dailyRhythm = require('./lib/daily-rhythm.js');
const skillTree = require('./lib/skill-tree.js');
const { preLlmCheck } = require('./lib/preLlmCheck.js');
const { postLlmCheck } = require('./lib/postLlmCheck.js');
const session = require('./lib/session.js');
const { createHeart } = require('./lib/heart.js');
const { createTime } = require('./lib/time.js');
const { analyzeRhythm, ACTIONS: RHYTHM_ACTIONS } = require('./lib/rhythm.js');
const DATA_DIR = path.join(__dirname, 'data');

// ===== 心 + 时间感（跨对话持久化）=====
const heart = createHeart();
const timeSense = createTime();
const HEART_STATE_PATH = path.join(DATA_DIR, 'heart-state.json');

// 启动时恢复心状态
try {
  if (fs.existsSync(HEART_STATE_PATH)) {
    const saved = JSON.parse(fs.readFileSync(HEART_STATE_PATH, 'utf-8'));
    heart.restore(saved);
    // 启动时按真实间隔衰减一次
    const elapsed = Date.now() - (saved.lastInteraction || Date.now());
    if (elapsed > 60000) heart.decay(elapsed); // 超过1分钟才衰减
    console.log('心状态已恢复:', heart.type, heart.score, '衰减', Math.round(elapsed / 60000), '分钟');
  }
} catch (e) { console.warn('心状态恢复失败，从默认开始:', e.message); }

function saveHeartState() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(HEART_STATE_PATH, JSON.stringify(heart.getState(), null, 2), 'utf-8');
  } catch (e) { console.error('心状态保存失败:', e.message); }
}

// 跨轮自我修正提示：上一轮回复被 postLlmCheck 检出问题时，下一轮注入温和提示
let selfCorrectionHint = '';

// ===== System Prompt（统一人格构造）=====
function buildSystemPrompt(emotionBlock, timeBlock, stateBlock, userQuery = '', l4Block = '', projectBlock = '', flashBlock = '', skillBlock = '', rhythmHint = '') {
  // 上一轮被检出的自我修正提示（用完即清，避免累积污染）
  if (selfCorrectionHint) {
    emotionBlock = (emotionBlock ? emotionBlock + '\n' : '') + `【自我修正】${selfCorrectionHint}`;
    selfCorrectionHint = '';
  }

  // 节奏提示注入：沉默规则 + 动态 hint
  let rhythmBlock = '';
  rhythmBlock += '\n【节奏·沉默规则】不是每句话都需要你接。他嗯了一声，你可以只回"嗯"，或者不回。沉默不是尴尬。有时候不说比说更对。他随口一句不一定要接话。好朋友坐一起，有时候各喝各的茶。';
  if (rhythmHint === '极简') {
    rhythmBlock += '\n【节奏·此刻】这刻不用展开，一两字够了。';
  } else if (rhythmHint === '降温') {
    rhythmBlock += '\n【节奏·此刻】对话在自然降温，回复简短，不用硬接。';
  }

  // 项目状态 + 闪念 + 技能追加到 stateBlock（与 persona 结构对齐）
  const extraBlock = [projectBlock, flashBlock, skillBlock].filter(Boolean).join('\n');
  const combinedState = extraBlock ? (stateBlock ? stateBlock + '\n' + extraBlock : extraBlock) : stateBlock;
  const combinedEmotion = emotionBlock ? emotionBlock + rhythmBlock : rhythmBlock;
  return buildPersonaPrompt({
    projectRoot: __dirname,
    dataDir: DATA_DIR,
    mode: confidant?.currentMode || 'chat',
    userQuery,
    stateBlock: combinedState,
    emotionBlock: combinedEmotion,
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
async function postRound(res, { currentState, userText, fullResponse, skipL3, useAgent, intent, mode }) {
  if (fullResponse) {
    state.updateState(currentState, userText, fullResponse);
    state.saveState(currentState);

    // AI 回复也扰动心（让心追踪对话情绪弧线，但强度低一些）
    heart.perturbFromText(fullResponse);
    saveHeartState();

    // Post-LLM 质量检查：检出「作为AI」等出戏话时，下一轮注入温和修正
    // verbose 阈值按意图/模式放行：创作、分析允许长回复，语音、闲聊保持克制
    const check = postLlmCheck(fullResponse, { intent, mode });
    if (check.warning) {
      console.log(`[质检] ${check.label}: ${check.hint}`);
      selfCorrectionHint = check.hint;
    }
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

  // 重要性信号检测：用户显式标记 + 情绪强度 → 自动提议入 L2
  if (userText && !skipL3) {
    try {
      const importance = memory.detectImportance(userText, {
        isEmotional: heart.type !== 'calm' && heart.score > 60,
        isActionable: false, // 后续可从 router intent 判断
      });
      if (importance >= 80) {
        const result = memory.proposeMemory(DATA_DIR, {
          content: userText.slice(0, 200),
          category: 'wisdom',
          source: 'life',
          importance,
          isEmotional: heart.type !== 'calm' && heart.score > 60,
          proposedBy: 'auto-detect',
        });
        if (result.action === 'created') {
          console.log(`[记忆] 重要性 ${importance}，自动入库 L2: "${userText.slice(0, 40)}..."`);
        }
      }
    } catch (e) { /* 静默，不影响对话 */ }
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

  // 持久化用户消息（提前到所有可能 return 的分支之前，保证前后端单一事实源一致）
  // 无论最终观澄选择说/听/嗯，用户说的这句话都要进 events，否则下次回忆缺一环
  if (userText && !skipL3) {
    try {
      if (useAgent) {
        memory.recordTurn(DATA_DIR, { type: 'conversation', role: 'user', content: userText });
      } else {
        memory.addL3(DATA_DIR, 'user', userText);
      }
    } catch (e) { console.error('用户记忆写入失败:', e.message); }
  }

  const currentState = state.loadState();
  const stateBlock = state.formatStateBlock(currentState);

  // ── 心 + 时间感：每轮对话前扰动 + 衰减，注入 system prompt ──
  if (userText) {
    const signal = heart.perturbFromText(userText);  // 用户文本扰动情绪
    if (signal) console.log(`[心] 检测到 ${signal.type} (置信 ${signal.confidence.toFixed(2)})`);
  }
  heart.decay();  // 时间衰减
  const emotionBlock = heart.promptHint();

  const lastActiveMs = currentState.lastActive ? new Date(currentState.lastActive).getTime() : 0;
  const timeBlock = timeSense.promptHint(lastActiveMs || null);

  console.log(`[心] ${heart.type} ${heart.score} | [时间] ${timeSense.period().period}`);
  saveHeartState();  // 每轮前持久化，防止崩溃丢状态

  // ── 节奏决策：回合感知 + 心时喂参 → 听/说/嗯 + 停顿 ──
  let rhythmDecision = null;
  try {
    const rhythmTimeCtx = { ...timeSense.period(), isReunion: timeSense.reunionType(lastActiveMs || 0) !== null };
    rhythmDecision = analyzeRhythm(messages, heart.getState(), rhythmTimeCtx);
    console.log(`[节奏] ${rhythmDecision.action} | pause=${rhythmDecision.pauseMs}ms | hint=${rhythmDecision.promptHint || '-'} | reason=${rhythmDecision.reason}`);
  } catch (e) {
    console.error('[节奏] 决策异常，跳过:', e.message);
    rhythmDecision = null;
  }

  if (rhythmDecision && rhythmDecision.action === RHYTHM_ACTIONS.LISTEN) {
    // 选择沉默：不调 LLM，前端显示安静态
    sseEvent(res, { type: 'silence', reason: rhythmDecision.reason });
    return sseDone(res);
  }

  // 停顿：让前端显示思考态
  if (rhythmDecision && rhythmDecision.pauseMs > 0) {
    sseEvent(res, { type: 'pause', duration: rhythmDecision.pauseMs });
    await new Promise(r => setTimeout(r, rhythmDecision.pauseMs));
  }

  const rhythmHint = rhythmDecision?.promptHint || '';  // 传入 buildSystemPrompt

  // 意图路由先行（L4 检索依赖它，Agent 路径也复用）
  const intent = classify(userText);
  const routerTools = allowedToolsFor(intent);

  // L4（Obsidian）只在意图挂载 knowledge 工具时检索，闲聊/情感不扫 vault（省时省 token）
  const wantsKnowledge = routerTools.includes('knowledge');
  const l4Context = wantsKnowledge ? obsidianRetrieval.retrieve(userText, 1) : '';
  const l4Block = l4Context ? `【你的思考记录】\n${l4Context}` : '';

  // 项目状态 + 闪念 + 技能概览（L3 的"我在做什么"+"灵光一现"+"我会什么"）
  const projectBlock = projectState.promptBlock(DATA_DIR);
  const flashBlock = flashIdeas.promptBlock(DATA_DIR);
  const skillBlock = skillTree.promptBlock(DATA_DIR);

  // 语音模式：口语化约束，抑制 Markdown 与长篇（通话也可走 Agent，手足照挂）
  const voiceSuffix = mode === 'call'
    ? '\n\n【语音模式】你正在用语音跟对方说话：短句、口语化、自然，像打电话。不要用任何 Markdown（不要 #、**、列表、1.2.3 编号），三到五句内说完。'
    : '';

  let fullResponse = '';
  let sentenceBuffer = '';

  try {
    if (useAgent) {
      // 工具白名单：Web 壳不挂 shell（shell 属于终端壳）
      // 文字/语音只要走 Agent，就始终挂上 knowledge + browser，
      // 否则闲聊分类会把手足卸掉，界面上看不到、也调不到工具。
      const allowedTools = [...new Set([
        ...routerTools.filter(t => t !== 'shell'),
        'knowledge',
        'browser',
      ])];
      const handsHint = allowedTools.length
        ? '\n\n【手足】需要时再动：翻自己的笔记用 knowledge；查网上的事实、天气或打开链接用 browser。闲聊、陪着说话时不要调用。'
        : '';
      const baseSystem = buildSystemPrompt(emotionBlock, timeBlock, stateBlock, userText, l4Block, projectBlock, flashBlock, skillBlock, rhythmHint) + voiceSuffix + handsHint;

      console.log(`[router] ${userText.slice(0, 24)} → ${intent} [${allowedTools.join(', ') || '无工具'}]`);

      // 记录技能使用（路由分类 → 技能匹配 → useCount++）
      const skillMatch = skillTree.matchSkill(DATA_DIR, userText);
      if (skillMatch) skillTree.recordUse(DATA_DIR, skillMatch.skill.id);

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
          sseEvent(res, { type: 'tool', name, input, phase: 'start' });
        },
        onToolResult: ({ name, sources }) => {
          sseEvent(res, { type: 'tool', name, phase: 'done', sources: sources || [] });
          if (name === 'knowledge') {
            sseEvent(res, { type: 'knowledge', sources });
          }
        },
      });

      // ── 非 Agent 模式：直接流式 ──
    } else {
      const systemMessage = { role: 'system', content: buildSystemPrompt(emotionBlock, timeBlock, stateBlock, userText, l4Block, projectBlock, flashBlock, skillBlock, rhythmHint) + voiceSuffix };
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

  // 共享后处理（异步，不卡 SSE 完成信号）
  postRound(res, { currentState, userText, fullResponse, skipL3, useAgent, intent, mode }).catch(e => {
    console.error('postRound 失败:', e.message);
  });

  sseDone(res);
});

// ===== /api/rhythm（对话节奏判断：沉默时「该不该接话」的 LLM 轻量兜底）=====
// 前端先用纯规则（public/js/rhythm.js）筛掉明显情况，只有「陈述句 + 沉默够久」
// 这种模糊地带才打到这里，让 LLM 用极少量 token 判一句。非流式，返回 { action }。
app.post('/api/rhythm', async (req, res) => {
  const { recent = [], lastUserText = '' } = req.body || {};

  if (!lastUserText || typeof lastUserText !== 'string') {
    return res.status(400).json({ error: '缺少 lastUserText' });
  }

  try {
    const { complete } = require('./lib/llm.js');
    // 只给最近几条 + 最后一句，把判断压到最低 token 成本
    const historyLines = (Array.isArray(recent) ? recent.slice(-6) : [])
      .map(m => `${m.role === 'user' ? '他' : '观澄'}：${String(m.content || '').slice(0, 60)}`)
      .join('\n');
    const prompt = [
      { role: 'system', content: '你是观澄。判断此刻该不该开口。只回答一个词：speak（接话）、listen（继续听）、silent（保持沉默）。不要解释。' },
      { role: 'user', content: `最近对话：\n${historyLines}\n\n他刚才说：${lastUserText.slice(0, 120)}\n\n现在沉默了一会儿。他是在等你接话，还是在思考/不想被打扰？` },
    ];

    const raw = (await complete(prompt, { temperature: 0.2, max_tokens: 8 })).trim().toLowerCase();
    let action = 'listen';
    if (raw.includes('speak')) action = 'speak';
    else if (raw.includes('silent') || raw.includes('沉默')) action = 'silent';

    console.log(`[rhythm] "${lastUserText.slice(0, 20)}" → ${action} (raw: ${raw})`);
    res.json({ action });
  } catch (err) {
    console.error('[rhythm] 判断失败:', err.message);
    // 失败时保守选择「继续听」，不打扰用户
    res.json({ action: 'listen' });
  }
});

// ===== DashScope TTS =====
const TTS_SCRIPT = path.join(__dirname, 'scripts', 'tts-synthesize.py');
const DASHSCOPE_API_KEY = process.env.DASHSCOPE_API_KEY;
const DASHSCOPE_TTS_VOICE = process.env.DASHSCOPE_TTS_VOICE;

app.post('/api/dashscope-tts', async (req, res) => {
  const { text, rate, volume } = req.body;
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

    console.log(`TTS: "${cleanText.slice(0, 40)}..." rate=${rate} vol=${volume}`);

    // 透传 rate/volume（来自心的 TTS 参数映射，让情绪真正影响语速/音量）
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

// ===== 项目状态 =====
app.get('/api/project', (req, res) => {
  res.json(projectState.getStatus(DATA_DIR));
});

app.post('/api/project', (req, res) => {
  const { name, status, progress, blockers, nextSteps } = req.body || {};
  if (!name) return res.status(400).json({ error: '请提供 name' });
  const result = projectState.updateCurrent(DATA_DIR, { name, status, progress, blockers, nextSteps });
  res.json({ ok: true, current: result.current });
});

// ===== 闪念捕捉 =====
app.post('/api/flash', (req, res) => {
  const { content, source } = req.body || {};
  if (!content || typeof content !== 'string') {
    return res.status(400).json({ error: '请提供 content' });
  }
  const item = flashIdeas.capture(DATA_DIR, content, source || 'chat');
  if (!item) return res.status(400).json({ error: '内容为空' });
  res.json({ ok: true, id: item.id });
});

app.get('/api/flash', (req, res) => {
  const { status, limit } = req.query;
  const items = flashIdeas.list(DATA_DIR, { status, limit: limit ? Number(limit) : 20 });
  res.json(items);
});

app.post('/api/flash/:id/confirm', (req, res) => {
  const { id } = req.params;
  const result = flashIdeas.confirm(DATA_DIR, id);
  // �7升格为 L2
  if (result.confirmed && result.content) {
    try {
      memory.proposeMemory(DATA_DIR, {
        content: result.content,
        category: 'wisdom',
        source: 'life',
        importance: 70,
        proposedBy: 'flash-confirmed',
      });
    } catch (e) { /* 静默 */ }
  }
  res.json(result);
});

// ===== 日节律 =====
app.get('/api/morning-brief', (req, res) => {
  const brief = dailyRhythm.morningBrief(DATA_DIR);
  res.json(brief);
});

app.get('/api/evening-review', (req, res) => {
  const review = dailyRhythm.eveningReview(DATA_DIR);
  res.json(review);
});

// ===== 技能树 =====
app.get('/api/skills', (req, res) => {
  res.json(skillTree.listAll(DATA_DIR));
});

app.post('/api/skills', (req, res) => {
  const { id, name, domain, triggers, tools } = req.body || {};
  if (!name) return res.status(400).json({ error: '请提供 name' });
  const skill = skillTree.addSkill(DATA_DIR, { id, name, domain, triggers, tools });
  if (!skill) return res.status(409).json({ error: '技能已存在' });
  res.json({ ok: true, skill });
});

// ===== 时间上下文（前端不再自己算时间，统一从后端读）=====
app.get('/api/time', (req, res) => {
  res.json(timeSense.period());
});

// ===== 心状态（前端读取情绪 + TTS 参数）=====
app.get('/api/heart', (req, res) => {
  res.json({
    state: heart.getState(),
    ttsParams: heart.ttsParams(),
    promptHint: heart.promptHint(),
  });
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

// ===== 会话 UI 结构持久化（真相源：data/ui-store/；记忆真相源仍是 events.jsonl，互不读写）=====
const uiStore = require('./lib/storage/ui-store.js');

// 会话 id 仅允许安全字符，防路径穿越
const SAFE_ID = /^[a-zA-Z0-9_-]{1,64}$/;

// 全量快照（前端启动时 adopt 或判断是否需要迁移）
app.get('/api/ui/snapshot', (req, res) => {
  const sessions = {};
  for (const id of uiStore.listSessionIds()) sessions[id] = uiStore.read(`session-${id}`, []);
  res.json({
    sessionsList: uiStore.read('sessions-list', []),
    sessions,
    currentSessionId: uiStore.read('current-session', null),
    callHistory: uiStore.read('call-history', []),
    callToday: uiStore.read('call-today', []),
  });
});

// 一次性迁移：前端检测到服务端为空时，把 localStorage 数据整包导入
app.post('/api/ui/import', (req, res) => {
  const { sessionsList = [], sessions = {}, currentSessionId = null, callHistory = [], callToday = [] } = req.body || {};
  if (!Array.isArray(sessionsList)) return res.status(400).json({ error: 'sessionsList 需为数组' });
  uiStore.write('sessions-list', sessionsList);
  if (currentSessionId && SAFE_ID.test(currentSessionId)) uiStore.write('current-session', currentSessionId);
  let imported = 0;
  for (const [id, msgs] of Object.entries(sessions)) {
    if (SAFE_ID.test(id) && Array.isArray(msgs)) { uiStore.write(`session-${id}`, msgs); imported++; }
  }
  uiStore.write('call-history', Array.isArray(callHistory) ? callHistory : []);
  uiStore.write('call-today', Array.isArray(callToday) ? callToday : []);
  res.json({ ok: true, imported });
});

// 会话列表（标题/时间/条数元信息）
app.put('/api/ui/sessions-list', (req, res) => {
  if (!Array.isArray(req.body)) return res.status(400).json({ error: '需为数组' });
  uiStore.write('sessions-list', req.body);
  res.json({ ok: true });
});

// 单会话消息
app.put('/api/ui/session/:id', (req, res) => {
  const { id } = req.params;
  if (!SAFE_ID.test(id)) return res.status(400).json({ error: '非法会话 id' });
  if (!Array.isArray(req.body)) return res.status(400).json({ error: '消息需为数组' });
  uiStore.write(`session-${id}`, req.body);
  res.json({ ok: true });
});

app.delete('/api/ui/session/:id', (req, res) => {
  const { id } = req.params;
  if (!SAFE_ID.test(id)) return res.status(400).json({ error: '非法会话 id' });
  uiStore.remove(`session-${id}`);
  res.json({ ok: true });
});

// 面对面：当日暂存 + 按日归档
app.put('/api/ui/call-today', (req, res) => {
  if (!Array.isArray(req.body)) return res.status(400).json({ error: '需为数组' });
  uiStore.write('call-today', req.body);
  res.json({ ok: true });
});

app.delete('/api/ui/call-today', (req, res) => {
  uiStore.remove('call-today');
  res.json({ ok: true });
});

app.put('/api/ui/call-history', (req, res) => {
  if (!Array.isArray(req.body)) return res.status(400).json({ error: '需为数组' });
  uiStore.write('call-history', req.body);
  res.json({ ok: true });
});

// ===== 扩展接口槽位（后续接入）=====

// 搜索：支持多种搜索引擎（统一走 lib/web-search.js 链）
// body: { query, engine: 'google'|'bing'|'baidu'|'deep'|'exa'|'auto' }
app.post('/api/search', async (req, res) => {
  const { query, engine = 'auto' } = req.body || {};
  if (!query) return res.status(400).json({ error: '缺少 query' });
  try {
    // URL 直接读正文（Jina Reader 优先）
    if (/^https?:\/\//i.test(query)) {
      const text = await webSearch.readPage(query);
      return res.json({ engine: 'read', query, results: [text], sources: [query] });
    }
    const out = await webSearch.searchForEngine(query, engine);
    res.json({
      engine,
      query,
      results: out ? [out.result] : [],
      source: out?.url,
      note: out ? undefined : '所有搜索渠道均不可达，请检查网络后重试',
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 知识库：笔记/档案检索（Obsidian vault，走 lib/obsidian-retrieval.js）
// body: { action: 'query'|'list'|'add', query?, data? }
app.post('/api/knowledge', async (req, res) => {
  const { action = 'query', query, data } = req.body || {};
  if (action === 'query') {
    if (!query) return res.status(400).json({ error: '缺少 query' });
    const { context, sources } = obsidianRetrieval.retrieveWithSources(query, 3);
    res.json({
      action,
      results: context ? [context] : [],
      sources,
      note: sources.length ? undefined : '知识库中没有找到相关笔记',
    });
  } else if (action === 'list') {
    const cfg = obsidianRetrieval.loadConfig();
    res.json({
      action,
      directories: Object.entries(cfg.directories || {}).map(([name, c]) => ({
        name, level: c.level || 'public', description: c.description || '',
      })),
    });
  } else {
    res.json({ action, results: [], note: '该操作暂未开放' });
  }
});

// MCP Server：管理和调用
// body: { action: 'list'|'call'|'config', server?, tool?, args? }
app.post('/api/mcp', async (req, res) => {
  const { action = 'list', server, tool, args } = req.body || {};
  // TODO: 接入 MCP 协议
  // list → 列出已连接的 MCP server 及其 tools
  // call → 调用指定 server 的 tool
  // config → 配置 MCP server 连接
  res.json({
    action,
    servers: [],
    note: 'MCP 接口待接入',
  });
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
