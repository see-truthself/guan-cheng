/**
 * soul/loop.js — ESM 适配器，委派到共享 lib/agent.js（CJS）
 *
 * Soul 类保留 messages/turnCount/loadHistory 用于 REPL 会话状态。
 * processTurn 委托给 Agent.turn()，工具调度通过 harness 注册表。
 */
import { createRequire } from 'node:module';
import path from 'path';
import { fileURLToPath } from 'url';

const require_ = createRequire(import.meta.url);
const Agent = require_('../../lib/agent.js');
const harness = require_('../../lib/harness');
const { buildPersonaPrompt } = require_('../../lib/persona.js');
const { classify, allowedToolsFor } = require_('../../lib/router.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// cli/soul/ → 项目根
const PROJECT_ROOT = path.join(__dirname, '..', '..');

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
    // 注意：MCP 挂载不放构造器——fire-and-forget 会 spawn 子进程占住事件循环，
    // 烟测拉 Soul 时进程永不退出（实测踩坑）。入口 cli.js 显式调用 mcp.loadMcpTools()。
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
    // 与 server.js 共用同一个人格构造：同一观澄，灵魂一致
    // skill 树方法论注入与 Web 对齐（matchSkill 命中即教法）
    let skillBlock = '';
    try {
      const skillTree = require_('../../lib/skill-tree.js');
      const m = skillTree.matchSkill(this.dataDir, userText);
      if (m) {
        skillTree.recordUse(this.dataDir, m.skill.id);
        skillBlock = '\n\n' + (m.skill.prompt || m.skill.method || '');
      }
    } catch { /* skill 树缺席不影响对话 */ }
    return buildPersonaPrompt({
      projectRoot: PROJECT_ROOT,
      dataDir: this.dataDir,
      userQuery: userText,
    }) + skillBlock;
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

    // 意图路由：按本轮输入动态挂载工具白名单（终端壳可以全量）
    // MCP 与 Web 对齐：按意图挂载（playwright 走 query/execute）
    const intent = classify(userInput);
    let mcpNames = [];
    try {
      const mcp = require_('../../lib/harness/mcp.js');
      mcpNames = mcp.toolNamesForIntent(intent);
    } catch { /* MCP 未装不影响基础工具 */ }
    this.agent.allowedTools = [...new Set([...allowedToolsFor(intent), ...mcpNames])];
    console.log(`[router] ${String(userInput).slice(0, 24)} → ${intent} [${this.agent.allowedTools.join(', ') || '无工具'}]`);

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
