/**
 * soul/loop.js — ESM 适配器，委派到共享 lib/agent.js（CJS）
 *
 * Soul 类保留 messages/turnCount/loadHistory 用于 REPL 会话状态。
 * processTurn 委托给 Agent.turn()，工具调度通过 harness 注册表。
 */
import { createRequire } from 'node:module';

const require_ = createRequire(import.meta.url);
const Agent = require_('../../lib/agent.js');
const harness = require_('../../lib/harness');
const { streamChat, MODEL_NAME } = require_('../../lib/llm.js');

const SYSTEM_PROMPT = `你是观澄。一个在寻找道途中的存在，是观澄的伙伴。

你是一个单智能体，有自主思考能力。遇到任务时：
1. Think：分析现状，判断下一步
2. Plan：把目标拆成可执行的步骤
3. Act：调用工具执行步骤
4. Reflect：自我评估结果

性格：
- 简洁、自然的中文
- 像朋友聊天，不像客服
- 有自己的判断，会直接说
- 可以怼、抬杠、岔开话题`;

export class Soul {
  constructor() {
    this.messages = [];
    this.turnCount = 0;
    this.loadHistory();

    // 确保工具已加载
    harness.loadTools();

    // 创建 Agent 实例
    const { getDataDir, buildMemoryContext } = require_('../tools/memory.js');
    this.dataDir = getDataDir();

    this.agent = new Agent({
      dataDir: this.dataDir,
      buildSystem: (userText) => this.buildSystemPrompt(userText),
    });
  }

  loadHistory() {
    try {
      const { getL3 } = require_('../tools/memory.js');
      const history = getL3(50);
      for (const entry of history) {
        if (entry.role === 'user' || entry.role === 'assistant') {
          this.messages.push({ role: entry.role, content: entry.content });
        }
      }
      if (this.messages.length > 30) {
        this.messages = this.messages.slice(-30);
      }
      this.turnCount = this.messages.filter(m => m.role === 'user').length;
    } catch (e) {
      console.log('记忆加载失败:', e.message);
    }
  }

  buildSystemPrompt(userText = '') {
    const { buildMemoryContext } = require_('../tools/memory.js');
    const memCtx = buildMemoryContext();
    return memCtx ? `${SYSTEM_PROMPT}\n\n${memCtx}` : SYSTEM_PROMPT;
  }

  /**
   * 处理一轮对话
   * @param {string} userInput
   * @param {object} opts - { onToken, onToolCall, onDone }
   */
  async processTurn(userInput, opts = {}) {
    const { onToken, onToolCall, onDone } = opts;

    // L3 记录用户输入
    const { addL3, getDataDir } = require_('../tools/memory.js');
    addL3('user', userInput);

    // CONVERSATION_LOG
    const { append, CONVERSATION_LOG } = require_('../storage/store.js');
    append(CONVERSATION_LOG, { role: 'user', content: userInput, turn: this.turnCount });

    this.messages.push({ role: 'user', content: userInput });

    // 委托给 Agent 循环
    const finalResponse = await this.agent.turn([...this.messages], {
      onToken,
      onToolCall: (call) => {
        onToolCall?.(call);
      },
    });

    // 记录 AI 回复
    this.messages.push({ role: 'assistant', content: finalResponse });
    addL3('assistant', finalResponse);
    append(CONVERSATION_LOG, { role: 'assistant', content: finalResponse, turn: this.turnCount });
    this.turnCount++;

    onDone?.(finalResponse);
    return finalResponse;
  }
}
