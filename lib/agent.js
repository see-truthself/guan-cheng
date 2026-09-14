/**
 * lib/agent.js — Agent 循环核心（CJS，CLI + Server 共用）
 *
 * 工具调用：OpenAI 原生 function calling（tool_calls），替代 XML 标签。
 *
 * 循环逻辑：
 *   while (steps < maxSteps):
 *     LLM 流式生成（注入 tools）→ 累积 content + tool_calls
 *     有 tool_calls → 逐个执行 → tool 消息回注 → 继续
 *     无 tool_calls → 自然停止
 *     同一组工具调用连续 3 次 → 防死循环停止
 *
 * streamFn 可注入（测试用），默认 lib/llm.js 的 streamRaw。
 */

const { streamRaw, describeLlmError } = require('./llm.js');
const harness = require('./harness');

const MAX_STEPS = 8;
const MAX_REPEAT = 3;
const MAX_TOOL_RESULT_CHARS = 2000;
const MAX_CONTEXT_MESSAGES = 20;

/**
 * 安全截断上下文：绝不切断 assistant(tool_calls) 与其 tool 结果消息的配对。
 *
 * 朴素 slice(-N) 可能恰好切在二者之间，留下"孤儿" tool 消息，
 * 部分 API 会因 tool_call_id 找不到对应 assistant 而报 400。
 * 这里从尾部往前取，遇到 tool 消息就把它的 tool_call_id 记为待配对，
 * 遇到携带该 id 的 assistant(tool_calls) 就配掉；取满 N 条且无待配对时停止。
 * 若开头仍有无法配对的孤儿 tool 消息（上下文从半途开始），直接丢弃。
 */
function sliceContext(messages, max = MAX_CONTEXT_MESSAGES) {
  const src = Array.isArray(messages) ? messages : [];

  const result = [];
  const pending = new Set(); // 尚未配对到 assistant 的 tool_call_id
  for (let i = src.length - 1; i >= 0; i--) {
    const m = src[i];
    if (m.role === 'tool' && m.tool_call_id) {
      pending.add(m.tool_call_id);
    } else if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) pending.delete(tc.id);
    }
    result.unshift(m);
    if (result.length >= max && pending.size === 0) break;
  }

  // 丢弃开头的孤儿 tool 消息（其 assistant 在窗口之外）
  while (result.length && result[0].role === 'tool' && pending.has(result[0].tool_call_id)) {
    pending.delete(result[0].tool_call_id);
    result.shift();
  }
  return result;
}

function truncateResult(content) {
  const s = String(content || '');
  if (s.length <= MAX_TOOL_RESULT_CHARS) return s;
  return s.slice(0, MAX_TOOL_RESULT_CHARS) + `…[结果截断，原 ${s.length} 字符]`;
}

function parseToolInput(t) {
  try {
    const parsed = t.args ? JSON.parse(t.args) : {};
    if (parsed.input != null) return typeof parsed.input === 'string' ? parsed.input : String(parsed.input);
    return typeof parsed === 'string' ? parsed : (t.args || '');
  } catch {
    return t.args || '';
  }
}

class Agent {
  /**
   * @param {object} opts
   * @param {string} [opts.dataDir] - data/ 目录路径（用于事件记录，null 则跳过）
   * @param {function} [opts.buildSystem] - (userText: string) => string，构建系统提示词
   * @param {Array<string>|null} [opts.allowedTools] - 工具白名单；null 表示全部工具
   * @param {function} [opts.streamFn] - (messages, opts) => AsyncGenerator，注入式流式调用
   * @param {function} [opts.transformContext] - (messages) => messages，每次调 LLM 前改写上下文
   *   （V7 记忆门控的正规入口：相关性召回替换裸 slice(-20)；返回新数组，不修改原数组）
   * @param {function} [opts.beforeToolCall] - ({name, input}) => ({block, reason}) | null
   *   工具执行守门员（Pi 同名设计）：返回 {block:true, reason} 则拒绝执行，
   *   拒绝以正常工具结果形态回喂模型（拒绝也是观察）；钩子抛异常自动放行，不拖垮循环
   */
  constructor(opts = {}) {
    this.dataDir = opts.dataDir || null;
    this.buildSystem = opts.buildSystem || (() => '你是观澄。');
    this.allowedTools = Array.isArray(opts.allowedTools) ? opts.allowedTools : null;
    this.streamFn = opts.streamFn || streamRaw;
    this.transformContext = typeof opts.transformContext === 'function' ? opts.transformContext : null;
    this.beforeToolCall = typeof opts.beforeToolCall === 'function' ? opts.beforeToolCall : null;
  }

  /**
   * 处理一轮对话
   * @param {Array} messages - [{role, content}]，最后一条为用户输入
   * @param {object} [callbacks]
   * @param {function} [callbacks.onToken] - (text: string) 流式 token
   * @param {function} [callbacks.onToolCall] - ({name, input}) 工具调用通知
   * @param {function} [callbacks.onToolResult] - ({name, input, content, sources}) 工具结果通知
   * @returns {Promise<string>} 最终回复文本
   */
  async turn(messages, callbacks = {}) {
    const { onToken, onToolCall, onToolResult } = callbacks;

    // 确保基础工具已加载。不能用"注册表非空"判断——MCP 开机注册后注册表非空，
    // 但 browser/knowledge/shell 可能从未从 tools/ 目录加载（实测 tools=0 事故）
    if (!harness.get('browser')) {
      harness.loadTools();
    }

    const tools = harness.buildOpenAITools(this.allowedTools);

    let steps = 0;
    const repeatTracker = { key: '', count: 0 };
    const ctx = [...messages]; // 工作副本，会追加 tool_calls / tool 消息
    let finalResponse = '';
    this.lastError = null; // 本轮 LLM 是否最终失败（供上层跳过记忆写入等副作用）
    // 本轮运行指标（V7.1.5 遥测：工具逐次耗时 + 重试次数，上层落盘 turn-metrics.jsonl）
    const turnStats = { retries: 0, tools: [] };
    this.turnStats = turnStats;

    while (steps < MAX_STEPS) {
      const baseSystem = this.buildSystem(ctx[ctx.length - 1]?.content || '');
      // 上下文门控钩子：V7 记忆召回的正规入口（相关性 > 裸 slice(-20)）
      let windowed = sliceContext(ctx);
      if (this.transformContext) {
        try {
          const transformed = this.transformContext(windowed);
          if (Array.isArray(transformed) && transformed.length > 0) windowed = transformed;
        } catch (e) { console.error('[agent] transformContext 钩子异常，退回默认窗口:', e.message); }
      }
      const ctxMessages = [
        { role: 'system', content: baseSystem },
        ...windowed,
      ];

      // 流式 LLM 调用：累积 content 与 tool_calls，实时转发 token
      let fullText = '';
      const toolCalls = new Map(); // index -> { id, name, args }
      const runStream = async () => {
        toolCalls.clear();
        const llmOpts = tools.length ? { tools, tool_choice: 'auto' } : {};
        for await (const chunk of this.streamFn(ctxMessages, llmOpts)) {
          const delta = chunk?.choices?.[0]?.delta;
          if (!delta) continue;
          if (delta.content) {
            fullText += delta.content;
            onToken?.(delta.content);
          }
          for (const tc of delta.tool_calls || []) {
            const idx = typeof tc.index === 'number' ? tc.index : 0;
            const cur = toolCalls.get(idx) || { id: '', name: '', args: '' };
            if (tc.id) cur.id = tc.id;
            if (tc.function?.name) cur.name += tc.function.name;
            if (tc.function?.arguments) cur.args += tc.function.arguments;
            toolCalls.set(idx, cur);
          }
        }
      };
      try {
        try {
          await runStream();
        } catch (firstErr) {
          // 本步一个 token 都没产出时才可重试：ctx 未变、onToken 未触发，重试对用户无感；
          // 已有内容外发则重试会重复前半句，直接进入兜底。
          // 451/审查拦截除外：同样的上下文重发必然再被拦，不浪费这次注定失败的调用。
          if (fullText || firstErr?.status === 451) throw firstErr;
          console.error('[agent] LLM 流失败（无内容产出，重试一次）:', describeLlmError(firstErr));
          turnStats.retries++;
          await new Promise(r => setTimeout(r, 500));
          await runStream();
        }
      } catch (e) {
        console.error('[agent] LLM 调用失败（已重试）:', describeLlmError(e));
        this.lastError = { message: e.message, status: e.status ?? null, code: e.code ?? null, detail: describeLlmError(e) };
        // 451=云端审查拦截：搜索内容过审失败是"查新闻"类任务常态，说原因比"墨迹散了"诚实
        finalResponse = fullText
          || (e?.status === 451 ? '这个话题我查到的东西过不了云端审查，说不出来。换个话题聊？' : '墨迹散了，稍后再试。');
        if (!fullText) onToken?.(finalResponse); // 流未产生任何内容时兜底
        break;
      }

      if (toolCalls.size === 0) {
        // 无工具调用 → 自然停止
        finalResponse = fullText;
        break;
      }

      // 防死循环：同一组工具调用连续 3 次
      const repeatKey = [...toolCalls.values()]
        .map(t => `${t.name}:${t.args}`)
        .sort()
        .join('|');
      if (repeatKey === repeatTracker.key) {
        repeatTracker.count++;
        if (repeatTracker.count >= MAX_REPEAT) {
          finalResponse = fullText || '[工具重复调用已达上限，请换个方式提问]';
          console.error(`[agent] 重复调用检测: ${repeatKey} x${repeatTracker.count}，强制停止`);
          break;
        }
      } else {
        repeatTracker.key = repeatKey;
        repeatTracker.count = 1;
      }

      // 记录 assistant 消息（含 tool_calls），id 兜底生成
      const calls = [...toolCalls.values()].map((t, i) => ({
        ...t,
        id: t.id || `call_${steps}_${i}`,
      }));
      ctx.push({
        role: 'assistant',
        content: fullText || null,
        tool_calls: calls.map(t => ({
          id: t.id,
          type: 'function',
          function: { name: t.name, arguments: t.args || '{}' },
        })),
      });

      // 逐个执行工具
      for (const t of calls) {
        const input = parseToolInput(t);

        // 通知外部
        onToolCall?.({ name: t.name, input });

        // 守门钩子：拒绝以正常工具结果形态回喂模型（拒绝也是观察，模型可自行调整）
        // 钩子抛异常自动放行——钩子坏了循环不能坏
        let blocked = null;
        if (this.beforeToolCall) {
          try {
            blocked = await this.beforeToolCall({ name: t.name, input });
          } catch (e) {
            console.error('[agent] beforeToolCall 钩子异常，放行:', e.message);
          }
        }

        let content;
        const toolStart = Date.now();
        if (blocked && blocked.block) {
          content = truncateResult(`[守门员拦截] ${blocked.reason || '该调用被策略拒绝'}。请换一种方式完成，或直接基于已有信息回答。`);
          console.log(`[agent] beforeToolCall 拦截 ${t.name}: ${blocked.reason || ''}`);
        } else {
          const toolResult = await harness.executeDetailed(t.name, input, this.allowedTools);
          content = truncateResult(toolResult.content);
        }
        turnStats.tools.push({ name: t.name, ms: Date.now() - toolStart, blocked: !!(blocked && blocked.block) });
        onToolResult?.({ name: t.name, input, content });

        // 事件记录：工具结果是独立事件类型，不属于对话
        if (this.dataDir) {
          try {
            const memory = require('./memory/index.js');
            memory.recordTurn(this.dataDir, {
              type: 'tool_result',
              role: 'system',
              tool: t.name,
              input,
              content,
            });
          } catch { /* 静默 */ }
        }

        ctx.push({ role: 'tool', tool_call_id: t.id, content });
      }

      steps++;
    }

    if (steps >= MAX_STEPS && !finalResponse) {
      finalResponse = '[已达最大步数，未能完成任务]';
    }

    return finalResponse;
  }
}

module.exports = Agent;
module.exports.sliceContext = sliceContext;
