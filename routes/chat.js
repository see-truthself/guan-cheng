/**
 * routes/chat.js — /api/chat 路由 + SSE 辅助 + 对话后处理
 *
 * 职责：收请求 → 心/时/节奏/神聚决策 → LLM 调用 → 记忆写入 → SSE 响应
 * 依赖：memory, state, heart, time, rhythm, persona, llm, agent, router, preLlmCheck, postLlmCheck, session, obsidian-retrieval, project-state, flash-ideas, skill-tree
 */

const express = require('express');
const router = express.Router();
const memory = require('../lib/memory/index.js');
const state = require('../lib/state.js');
const projectState = require('../lib/project-state.js');
const flashIdeas = require('../lib/flash-ideas.js');
const skillTree = require('../lib/skill-tree.js');
const { preLlmCheck } = require('../lib/preLlmCheck.js');
const { postLlmCheck } = require('../lib/postLlmCheck.js');
const session = require('../lib/session.js');
const { getSharedHeart } = require('../lib/heart.js');
const { createTime } = require('../lib/time.js');
const { analyzeRhythm, ACTIONS: RHYTHM_ACTIONS } = require('../lib/rhythm.js');
const { buildPersonaPromptDetailed, summarizeBlocks } = require('../lib/persona.js');
const { client, MODEL, complete, describeLlmError } = require('../lib/llm.js');
const tokenMeter = require('../lib/token-meter.js');
const Agent = require('../lib/agent.js');
const { classify, allowedToolsFor } = require('../lib/router.js');
const mcp = require('../lib/harness/mcp.js');
const attention = require('../lib/attention.js');
const taskQueue = require('../lib/task-queue.js');

// 慢活措辞（A→C 出口的规则化触发，V7.1 不上 LLM；急活照旧当场 ReAct）
const SEED_TASK_RE = /回头帮我|回头发我|等下帮我研究|之后帮我研究|有空帮我|稍后帮我|记下来.{0,6}帮我/;
const obsidianRetrieval = require('../lib/obsidian-retrieval.js');
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');

// 心 + 时间感（跨对话持久化）
const heart = getSharedHeart(); // 与 life-loop（Loop B）共享的同一颗心
const timeSense = createTime();
const HEART_STATE_PATH = path.join(DATA_DIR, 'heart-state.json');

// 跨轮自我修正提示
let selfCorrectionHint = '';

// 更正标记：矛盾 + 更正词 → 自动归档旧记忆
const CORRECTION_PATTERN = /(其实|现在不|已经不|不再|变了|改主意|之前.{0,6}(错|不对)|现在.{0,6}(喜欢|想|要|打算)|不那样|早就不)/;

// 启动时恢复心状态
try {
  if (fs.existsSync(HEART_STATE_PATH)) {
    const saved = JSON.parse(fs.readFileSync(HEART_STATE_PATH, 'utf-8'));
    heart.restore(saved);
    const elapsed = Date.now() - (saved.lastInteraction || Date.now());
    if (elapsed > 60000) heart.decay(elapsed);
    console.log('心状态已恢复:', heart.type, heart.score, '衰减', Math.round(elapsed / 60000), '分钟');
  }
} catch (e) { console.warn('心状态恢复失败，从默认开始:', e.message); }

// 异步写盘：同步版会阻塞事件循环，拖慢并发 SSE 心跳与下一轮首字
async function saveHeartState() {
  try {
    await fs.promises.mkdir(DATA_DIR, { recursive: true });
    await fs.promises.writeFile(HEART_STATE_PATH, JSON.stringify(heart.getState(), null, 2), 'utf-8');
  } catch (e) { console.error('心状态保存失败:', e.message); }
}

// ===== SSE 辅助 =====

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

// ===== SSE 分句判定 =====
// 判定对象是缓冲区整体（不是当前 token）：句读恰好拼在上个 token 尾部时不漏发。
// 文字模式放宽到逗号/顿号/冒号或 12 字兜底，首字更快；通话模式保持整句
// （前端 mouth.js 自己从累积文本切句喂 TTS，整句粒度事件量最小）。
const HARD_END = /[。！？；…\n]/;
const SOFT_BREAK = /[，,、：:]/;
function shouldFlush(buf, mode) {
  if (HARD_END.test(buf)) return true;
  if (mode !== 'call' && (SOFT_BREAK.test(buf) || buf.length >= 12)) return true;
  return false;
}

// 按实际工具集生成【手足】提示；空集 = 纯闲聊轮，不挂 schema 也不教模型用工具
// （旧代码无条件并入 knowledge+browser，router 白名单被架空，闲聊轮也被诱导调工具）
function buildHandsHint(tools, mode) {
  if (!tools.length) return '';
  const parts = [];
  if (tools.includes('knowledge')) parts.push('翻自己的笔记用 knowledge');
  if (tools.includes('browser')) parts.push('查网上的事实、天气或打开链接用 browser');
  if (tools.some(t => t.startsWith('mcp__'))) parts.push('需要真正打开网页点按钮、填表单时用 mcp__ 开头的浏览器工具');
  if (!parts.length) return '';
  let hint = `\n\n【手足】需要时再动：${parts.join('；')}。闲聊、陪着说话时不要调用。`;
  // 时效性强制令（实测：模型会凭旧记忆编"新闻"而不伸手）：
  // 涉及"今天/最近/新闻/新鲜事"这类会过期的内容，必须查证后再说
  if (tools.includes('browser')) {
    hint += '\n凡涉及天气、新闻、"最近/今天发生什么"等时效性内容：必须先用 browser 查证，禁止凭训练记忆回答——记忆里的"新闻"全是旧的。';
    if (mode === 'call') hint += '语音里他随口要查什么就直接查，别先问"要不要我查"。';
  }
  return hint;
}

// 手动模式锁定（call 界面模式选择器传值；合法值外的都当没传——自动档）
// 「口语」双层生效：focus 提示切陪练语义 + persona 叠 oral 模式人设（口语陪练经验块）
const FOCUS_LOCKS = ['陪伴', '口语', '写作', '分析'];

// ===== 对话后处理 =====

async function postRound(opts) {
  const { currentState, userText, fullResponse, skipL3, useAgent, intent, mode, llmFailed, emotionSignal } = opts;
  // llmFailed：本轮回复是兜底文案而非真实生成，状态/记忆/会话都不要被它污染
  if (fullResponse && !llmFailed) {
    state.updateState(currentState, userText, fullResponse, emotionSignal);
    heart.perturbFromText(fullResponse);

    const check = postLlmCheck(fullResponse, { intent, mode });
    if (check.warning) {
      console.log(`[质检] ${check.label}: ${check.hint}`);
      selfCorrectionHint = check.hint;
    }
    // state.json 与 heart-state.json 是不同文件，并行写
    await Promise.all([state.saveStateAsync(currentState), saveHeartState()]);
  }

  if (fullResponse && !llmFailed && !skipL3) {
    try {
      if (useAgent) {
        await memory.recordTurnAsync(DATA_DIR, { type: 'conversation', role: 'assistant', content: fullResponse });
      } else {
        await memory.addL3Async(DATA_DIR, 'assistant', fullResponse);
      }
    } catch (e) { console.error('助手记忆写入失败:', e.message); }
  }

  if (!llmFailed && (userText || fullResponse)) {
    try { await session.saveSessionTurnAsync({ user: userText, assistant: fullResponse }, DATA_DIR); }
    catch (e) { console.error('会话保存失败:', e.message); }
  }

  // A→C 种任务出口（V7.1 规则化，零 LLM）：显式慢活措辞才入队，
  // 急活照旧当场 ReAct。V7.2 的 work-loop 来消化。
  if (!llmFailed && userText && SEED_TASK_RE.test(userText)) {
    const task = userText.replace(SEED_TASK_RE, '').trim().slice(0, 120);
    if (task) {
      try {
        const r = taskQueue.addTask(task, { source: 'chat', note: 'V7.1 规则化出口' });
        if (r.ok) console.log(`[队列] 种下慢活: "${task.slice(0, 40)}" (id=${r.entry.id})`);
      } catch (e) { console.error('种任务失败:', e.message); }
    }
  }

  if (userText && !skipL3) {
    try {
      const importance = memory.detectImportance(userText, {
        isEmotional: heart.type !== 'calm' && heart.score > 60,
        isActionable: false,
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
    } catch (e) { /* 静默 */ }
  }
}

// ===== 人格构造（server.js buildSystemPrompt 的简化版） =====

function buildSystemPrompt(opts = {}) {
  // 注意用 let：selfCorrectionHint 分支会向 emotionBlock 追加【自我修正】
  // （旧代码 const 解构 + 重新赋值 → "Assignment to constant variable"，一旦触发每轮必挂）
  let {
    emotionBlock = '', timeBlock = '', stateBlock = '', userQuery = '',
    l4Block = '', projectBlock = '', flashBlock = '', skillBlock = '',
    rhythmHint = '', reviewBlock = '', mode = 'chat', includeWarmUp = true,
    focusLock = null,
    // 以下三项不由本函数拼进 prompt，仅用于把"prompt 之外的附加块"并进同一份分块埋点
    focusBlock = '', voiceSuffix = '', handsHint = '',
  } = opts;

  if (selfCorrectionHint) {
    emotionBlock = (emotionBlock ? emotionBlock + '\n' : '') + `【自我修正】${selfCorrectionHint}`;
    selfCorrectionHint = '';
  }

  let rhythmBlock = '';
  rhythmBlock += '\n【节奏·沉默规则】不是每句话都需要你接。他嗯了一声，你可以只回"嗯"，或者不回。沉默不是尴尬。有时候不说比说更对。他随口一句不一定要接话。好朋友坐一起，有时候各喝各的茶。';
  if (rhythmHint === '极简') rhythmBlock += '\n【节奏·此刻】这刻不用展开，一两字够了。';
  else if (rhythmHint === '降温') rhythmBlock += '\n【节奏·此刻】对话在自然降温，回复简短，不用硬接。';

  const extraBlock = [projectBlock, flashBlock, skillBlock].filter(Boolean).join('\n');
  const combinedState = extraBlock ? (stateBlock ? stateBlock + '\n' + extraBlock : extraBlock) : stateBlock;
  const combinedEmotion = emotionBlock ? emotionBlock + rhythmBlock : rhythmBlock;
  const usedMode = focusLock === '口语' ? 'oral' : (mode || 'chat');

  const built = buildPersonaPromptDetailed({
    projectRoot: path.join(__dirname, '..'),
    dataDir: DATA_DIR,
    // 「口语」锁定时叠 oral 模式人设（口语陪练自我认知+经验块），其余用 chat
    mode: usedMode,
    userQuery,
    stateBlock: combinedState,
    emotionBlock: combinedEmotion,
    timeBlock,
    l4Block,
    memoryBudget: 1200,
    l3Limit: 10,
    reviewBlock,
    includeWarmUp,
  });

  // 分块埋点：每轮一次，异步落盘，不阻塞 SSE 首字
  try {
    const outer = summarizeBlocks([
      ['focusHint', focusBlock],
      ['voiceMode', voiceSuffix],
      ['handsHint', handsHint],
    ]);
    tokenMeter.recordPromptBreakdown({
      mode: usedMode,
      source: 'web',
      blocks: [...built.blocks, ...outer],
      totalChars: built.totalChars + outer.reduce((s, b) => s + b.chars, 0),
      estTokens: built.estTokens + outer.reduce((s, b) => s + b.estTokens, 0),
    });
  } catch (e) {
    /* 观测失败不影响对话 */
  }

  return built.prompt;
}

// ===== /api/chat（SSE 流式）=====

router.post('/', async (req, res) => {
  const { messages = [], skipL3 = false, useAgent = false, mode = 'chat', mood, focusLock } = req.body;

  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: '请提供 messages 数组' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  // ===== V7.1.5 遥测：每轮运行指标（首字耗时/工具逐次耗时/失败与重试）=====
  // 首个 SSE 字节即首字——含 silence/pause 等早期反馈，与用户感知一致
  const t0 = Date.now();
  let firstByteMs = null;
  const _rawWrite = res.write.bind(res);
  res.write = (...args) => {
    if (firstByteMs === null) firstByteMs = Date.now() - t0;
    return _rawWrite(...args);
  };
  const metrics = { mode, intent: null, focus: null, path: 'unknown', tools: [], llmFailed: false, retries: 0 };
  const flushMetrics = () => {
    try {
      tokenMeter.recordTurnMetrics({ ...metrics, ttftMs: firstByteMs, totalMs: Date.now() - t0 });
    } catch (e) { /* 观测失败不影响对话 */ }
  };

  const lastUser = [...messages].reverse().find(m => m.role === 'user');
  const userText = lastUser?.content || '';

  // 乱码守门
  if (/�/.test(userText)) {
    metrics.path = 'garbled';
    flushMetrics();
    sseError(res, '收到乱码，请检查输入编码（需 UTF-8）。');
    return sseDone(res);
  }

  // Pre-LLM 前置检查
  const check = preLlmCheck(userText);
  if (check.skipLlm) {
    metrics.path = 'prellm';
    flushMetrics();
    sseText(res, check.reply);
    return sseDone(res);
  }

  // 持久化用户消息（异步写盘，保持在 recall/矛盾检测之前——
  // BM25 召回需要包含刚写入的这条用户消息）
  if (userText && !skipL3) {
    try {
      if (useAgent) {
        await memory.recordTurnAsync(DATA_DIR, { type: 'conversation', role: 'user', content: userText });
      } else {
        await memory.addL3Async(DATA_DIR, 'user', userText);
      }
    } catch (e) { console.error('用户记忆写入失败:', e.message); }
  }

  // 检索后反馈：矛盾检测
  let reviewBlock = '';
  if (userText && !skipL3) {
    try {
      const conflicts = memory.findConflicts(DATA_DIR, userText, { minOverlap: 4 });
      if (conflicts.length > 0) {
        if (CORRECTION_PATTERN.test(userText)) {
          for (const c of conflicts) {
            memory.manageMemory(DATA_DIR, 'supersede', { id: c.id, by: userText.slice(0, 80) });
            console.log(`[记忆] 矛盾修正，归档「${c.content.slice(0, 30)}…」`);
          }
        } else {
          reviewBlock = `【记忆复核】他刚才说"${userText.slice(0, 60)}"，和旧记忆"${conflicts[0].content}"可能矛盾。别急着下结论，可以自然地确认一下现在的真实情况。`;
        }
      }
    } catch (e) { /* 静默 */ }
  }

  const currentState = state.loadState();
  const stateBlock = state.formatStateBlock(currentState);

  // 心 + 时间感（emotionSignal：本轮唯一情绪判读，state 账本只消费它）
  let emotionSignal = null;
  if (userText) {
    emotionSignal = heart.perturbFromText(userText);
    if (emotionSignal) console.log(`[心] 检测到 ${emotionSignal.type} (置信 ${emotionSignal.confidence.toFixed(2)})`);
  }
  heart.decay();
  const emotionBlock = heart.moodHint();

  const lastActiveMs = currentState.lastActive ? new Date(currentState.lastActive).getTime() : 0;
  const timeBlock = timeSense.promptHint(lastActiveMs || null);

  console.log(`[心] ${heart.type} ${heart.score} | [时间] ${timeSense.period().period}`);
  // 心状态持久化挪到 postRound/早退路径统一做（旧代码这里存一次、postRound 再存一次）

  // 节奏决策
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
    // 沉默轮 heart 已 perturb/decay，走不到 postRound，这里补一次持久化
    saveHeartState().catch(e => console.error('心状态保存失败:', e.message));
    metrics.path = 'silence';
    flushMetrics();
    sseEvent(res, { type: 'silence', reason: rhythmDecision.reason });
    return sseDone(res);
  }

  // 神聚焦点（rhythm 每轮现判；用户手动锁定时 lock 优先——call 界面模式选择器）
  const focus = FOCUS_LOCKS.includes(focusLock) ? focusLock : (rhythmDecision?.focus || '闲聊');
  metrics.focus = focus;
  const focusSource = FOCUS_LOCKS.includes(focusLock) ? 'lock' : 'auto';
  // 节奏器异常时已明确回退为 null；日志也必须走同一条回退，不能二次抛错。
  const rhythmReason = rhythmDecision?.reason || '-';
  console.log(`[神] focus=${focus}(${focusSource}) | action=${rhythmDecision?.action || '-'} | reason=${rhythmReason}`);
  const FOCUS_HINTS = {
    '陪伴': '【此刻重心】陪伴 — 先接住情绪，别急着给方案，别分析，陪着他。',
    '陪练': '【此刻重心】陪练 — 追问、纠错、展开，像教练一样推他一把。',
    '口语': '【此刻重心】口语陪练 — 你是口语搭档：引导他开口说英文，他说中文就温和地拉回英文，犯错了不打断、事后轻点一句。',
    '写作': '【此刻重心】写作 — 给具体反馈，别怕长，该展开就展开。',
    '分析': '【此刻重心】分析 — 给结构化的拆解和依据，像思维对手一样较真，别和稀泥。',
    '闲聊': '【此刻重心】闲聊 — 松弛，别端着，像朋友聊天。',
  };
  let focusBlock = FOCUS_HINTS[focus] || FOCUS_HINTS['闲聊'];
  if (userText) {
    const att = attention.calibrate(userText, focus); // A 侧校准（同话题抬分/换话题切换）
    const attBlock = attention.promptBlock();          // 有持续焦点时叠加（无值回退 rhythm 现判）
    if (attBlock) {
      console.log(`[注意] topic=${att.topic} conf=${att.confidence.toFixed(2)}`);
      focusBlock = focusBlock + '\n' + attBlock;
    }
  }

  // 闲聊轮不挂 project/flash/skill 块：纯聊天用不上，省几百 token 的云端"读题时间"
  // （首字延迟 95% 在 StepFun prefill，砍 prompt 是本地侧最后的杠杆）
  const needProject  = focus === '写作';
  const needFlash    = focus === '写作';
  const needSkill    = focus === '陪练';
  const needKnowledgeForFocus = focus === '陪练' || focus === '写作';

  const cappedPause = Math.min(rhythmDecision?.pauseMs || 0, 200);
  if (cappedPause > 0) {
    sseEvent(res, { type: 'pause', duration: cappedPause });
    await new Promise(r => setTimeout(r, cappedPause));
  }

  const rhythmHint = rhythmDecision?.promptHint || '';

  const intent = classify(userText);
  metrics.intent = intent;
  const routerTools = allowedToolsFor(intent);
  // 天气走轻量 browser（wttr.in 缓存秒回）；挂上真浏览器模型会舍近求远，还常被反爬拦
  const mcpTools = /天气|weather/i.test(userText) ? [] : mcp.toolNamesForIntent(intent);

  const wantsKnowledge = routerTools.includes('knowledge') && needKnowledgeForFocus;
  const l4Context = wantsKnowledge ? obsidianRetrieval.retrieve(userText, 1) : '';
  const l4Block = l4Context ? `【你的思考记录】\n${l4Context}` : '';

  const projectBlock = needProject  ? projectState.promptBlock(DATA_DIR) : '';
  const flashBlock   = needFlash    ? flashIdeas.promptBlock(DATA_DIR)   : '';
  const skillBlock   = needSkill    ? skillTree.promptBlock(DATA_DIR)    : '';

  const voiceSuffix = mode === 'call'
    ? '\n\n【语音模式】你正在用语音跟对方说话：短句、口语化、自然，像打电话。不要用任何 Markdown（不要 #、**、列表、1.2.3 编号），三到五句内说完。'
    : '';

  let fullResponse = '';
  let sentenceBuffer = '';
  let llmFailed = false;

  try {
    if (useAgent) {
      // 语音通话常驻基础工具：面对面说话时"顺口查一下"是高频动作，
      // 闲聊意图零挂载会让模型手里空空、只能答"我查不了"（09-06 实测回归）。
      // 文字闲聊维持零挂载省 token；MCP 仍按意图挂载。
      const callBase = mode === 'call' ? ['knowledge', 'browser'] : [];
      const allowedTools = [...new Set([
        ...routerTools.filter(t => t !== 'shell'),
        ...callBase,
        ...mcpTools,
      ])];
      const handsHint = buildHandsHint(allowedTools, mode);
      const baseSystem = focusBlock + '\n\n' + buildSystemPrompt({
        emotionBlock, timeBlock, stateBlock, userQuery: userText,
        l4Block, projectBlock, flashBlock, skillBlock, rhythmHint, reviewBlock, mode, focusLock,
        focusBlock, voiceSuffix, handsHint,
        // warmUp 门（V7.1.5 修复）：仅客户端没带历史（greeting/刷新恢复轮）才注入；
        // 带历史就靠 messages.slice(-20)，不与 memCtx 的近期对话重复（旧门槛 messages.length<6 实测 100% 误注入）
        includeWarmUp: messages.length <= 1,
      }) + voiceSuffix + handsHint;

      console.log(`[router] ${userText.slice(0, 24)} → ${intent} [${allowedTools.join(', ') || '无工具'}]`);

      const skillMatch = skillTree.matchSkill(DATA_DIR, userText);
      if (skillMatch) skillTree.recordUse(DATA_DIR, skillMatch.skill.id);

      const agent = new Agent({
        dataDir: null,
        buildSystem: () => baseSystem,
        // 守门钩子（规则的家）：天气轮禁真浏览器——路由挂载过滤是第一道（省 token），
        // 这里是第二道兜底，模型真调了就拦截并告知走轻路径
        beforeToolCall: ({ name, input }) => {
          if (String(name).startsWith('mcp__playwright__')
              && /天气|weather/i.test(`${userText} ${input || ''}`)) {
            return { block: true, reason: '天气查询走 browser 轻工具（wttr.in 秒回），不要动真浏览器' };
          }
          return null;
        },
        allowedTools,
      });

      fullResponse = await agent.turn(messages.slice(-20), {
        onToken: (token) => {
          sentenceBuffer += token;
          if (shouldFlush(sentenceBuffer, mode)) {
            if (sentenceBuffer.trim()) sseText(res, sentenceBuffer);
            sentenceBuffer = '';
          }
        },
        onToolCall: ({ name, input }) => {
          if (sentenceBuffer.trim()) { sseText(res, sentenceBuffer); sentenceBuffer = ''; }
          sseEvent(res, { type: 'tool', name, input, phase: 'start' });
        },
        onToolResult: ({ name, sources }) => {
          sseEvent(res, { type: 'tool', name, phase: 'done', sources: sources || [] });
          if (name === 'knowledge') sseEvent(res, { type: 'knowledge', sources });
        },
      });

      // agent 内部已重试仍失败：真实原因已由 agent 打进日志，这里标记失败，
      // 防止兜底文案被 postRound 写进记忆/会话
      if (agent.lastError) {
        console.error('[chat] agent 本轮回复为兜底文案，跳过回复侧副作用:', agent.lastError.detail);
      }
      llmFailed = !!agent.lastError;
      metrics.path = 'agent';
      metrics.tools = agent.turnStats?.tools || [];
      metrics.retries = agent.turnStats?.retries || 0;
    } else {
      const systemMessage = { role: 'system', content: focusBlock + '\n\n' + buildSystemPrompt({
        emotionBlock, timeBlock, stateBlock, userQuery: userText,
        l4Block, projectBlock, flashBlock, skillBlock, rhythmHint, reviewBlock, mode, focusLock,
        focusBlock, voiceSuffix,
        includeWarmUp: messages.length <= 1, // 同 agent 分支的 warmUp 门
      }) + voiceSuffix };
      const chatMessages = [systemMessage, ...messages.slice(-20)];
      metrics.path = 'direct';

      const consumeStream = async () => {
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
            if (shouldFlush(sentenceBuffer, mode)) {
              if (sentenceBuffer.trim()) sseText(res, sentenceBuffer);
              sentenceBuffer = '';
            }
          }
        }
      };

      try {
        await consumeStream();
      } catch (firstErr) {
        // 一个字都没外发时重试对用户无感；已有内容外发则重试会重复前半句
        if (fullResponse || sentenceBuffer) throw firstErr;
        console.error('[chat] LLM 流失败（无内容产出，重试一次）:', describeLlmError(firstErr));
        metrics.retries++;
        await new Promise(r => setTimeout(r, 500));
        await consumeStream();
      }
    }

    if (sentenceBuffer.trim()) sseText(res, sentenceBuffer);
  } catch (err) {
    console.error('Chat error:', describeLlmError(err));
    if (metrics.path === 'unknown') metrics.path = 'error';
    metrics.llmFailed = true;
    flushMetrics();
    sseError(res, '墨迹暂时散了，稍后再试。');
    sseDone(res);
    return;
  }

  postRound({ currentState, userText, fullResponse, skipL3, useAgent, intent, mode, llmFailed, emotionSignal }).catch(e => {
    console.error('postRound 失败:', e.message);
  });

  metrics.llmFailed = llmFailed;
  flushMetrics();
  sseDone(res);
});

module.exports = router;
