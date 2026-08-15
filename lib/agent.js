/**
 * lib/agent.js — Agent 循环核心（CJS，CLI + Server 共用）
 *
 * 替代 cli/soul/loop.js 的硬编码 ReAct 循环。
 * 工具调度通过 harness 注册表，加工具不改循环代码。
 *
 * 循环逻辑：
 *   while (steps < maxSteps):
 *     LLM 流式生成 → 提取工具调用标签 → 执行 → 结果回注 → 继续
 *     无工具调用 → 自然停止
 *     同工具同参数连续 3 次 → 防死循环停止
 */

const path = require('path');
const { streamChat } = require('./llm.js');
const harness = require('./harness');

const MAX_STEPS = 8;
const MAX_REPEAT = 3;

class Agent {
  /**
   * @param {object} opts
   * @param {string} [opts.dataDir] - data/ 目录路径（用于 L3 记录，null 则跳过）
   * @param {function} [opts.buildSystem] - (userText: string) => string，构建系统提示词（不含工具规则）
   */
  constructor(opts = {}) {
    this.dataDir = opts.dataDir || null;
    this.buildSystem = opts.buildSystem || (() => '你是观澄。');
    this.allowedTools = Array.isArray(opts.allowedTools) ? opts.allowedTools : null;
  }

  /**
   * 处理一轮对话
   * @param {Array} messages - [{role, content}]，最后一条为用户输入
   * @param {object} [callbacks]
   * @param {function} [callbacks.onToken] - (text: string) 流式 token
   * @param {function} [callbacks.onToolCall] - ({name, input}) 工具调用通知
   * @returns {Promise<string>} 最终回复文本
   */
  async turn(messages, callbacks = {}) {
    const { onToken, onToolCall, onToolResult } = callbacks;

    // 确保工具已加载
    if (harness.list().length === 0) {
      harness.loadTools();
    }

    let steps = 0;
    const repeatTracker = { key: '', count: 0 };
    const ctx = [...messages]; // 工作副本，会追加工具结果
    let finalResponse = '';

    while (steps < MAX_STEPS) {
      // 构建含工具规则的 system prompt
      const toolPrompt = harness.buildToolPrompt(this.allowedTools);
      const baseSystem = this.buildSystem(ctx[ctx.length - 1]?.content || '');
      const fullSystem = toolPrompt ? `${baseSystem}\n\n${toolPrompt}` : baseSystem;

      const ctxMessages = [
        { role: 'system', content: fullSystem },
        ...ctx.slice(-20),
      ];

      // 流式 LLM 调用，实时转发 token
      let fullText = '';
      try {
        for await (const token of streamChat(ctxMessages)) {
          fullText += token;
          onToken?.(token);
        }
      } catch (e) {
        console.error('[agent] LLM 调用失败:', e.message);
        finalResponse = fullText || '墨迹散了，稍后再试。';
        if (!fullText) onToken?.(finalResponse); // 流未产生任何内容时兜底
        break;
      }

      // 提取工具调用
      const call = harness.extractTagCall(fullText, this.allowedTools);
      if (!call) {
        // 无工具调用 → 自然停止
        finalResponse = fullText;
        break;
      }

      // 防死循环：同工具同参数连续 3 次
      const repeatKey = `${call.name}:${call.input}`;
      if (repeatKey === repeatTracker.key) {
        repeatTracker.count++;
        if (repeatTracker.count >= MAX_REPEAT) {
          finalResponse = fullText.replace(
            new RegExp(`<${harness.get(call.name)?.tag || call.name.toUpperCase()}>[\\s\\S]*?</\\1>`, 'i'),
            ''
          ).trim();
          if (!finalResponse) finalResponse = '[工具重复调用已达上限，请换个方式提问]';
          console.error(`[agent] 重复调用检测: ${repeatKey} x${repeatTracker.count}，强制停止`);
          break;
        }
      } else {
        repeatTracker.key = repeatKey;
        repeatTracker.count = 1;
      }

      // 通知外部
      onToolCall?.({ name: call.name, input: call.input });

      // 执行工具
      const toolResult = await harness.executeDetailed(call.name, call.input, this.allowedTools);
      const result = toolResult.content;
      onToolResult?.({ name: call.name, input: call.input, ...toolResult });

      // 事件记录：工具结果是独立事件类型，不属于对话
      if (this.dataDir) {
        try {
          const memory = require('./memory/index.js');
          memory.recordTurn(this.dataDir, {
            type: 'tool_result',
            role: 'system',
            tool: call.name,
            input: call.input,
            content: result,
          });
        } catch (e) { /* 静默 */ }
      }

      // 清理响应中的工具标签，保留其余文本作为 assistant 消息
      const toolTag = harness.get(call.name)?.tag || call.name.toUpperCase();
      const cleanText = fullText
        .replace(new RegExp(`<${toolTag}>[\\s\\S]*?</${toolTag}>`, 'i'), '')
        .trim();

      // 工具结果回注上下文（保留模型已说的自然语言部分）
      if (cleanText) {
        ctx.push({ role: 'assistant', content: cleanText });
      }
      ctx.push({
        role: 'user',
        content: `[工具执行结果]\n工具: <${toolTag}>${call.input}</${toolTag}>\n结果:\n${result}\n\n请基于以上结果继续。`,
      });

      steps++;
    }

    if (steps >= MAX_STEPS && !finalResponse) {
      finalResponse = '[已达最大步数，未能完成任务]';
    }

    return finalResponse;
  }
}

module.exports = Agent;
