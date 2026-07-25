/**
 * soul/loop.js — ReAct 自主循环核心
 *
 * 范式：Think → Plan → Act → Reflect
 * 观澄的"思考"，不直接调用工具，而是让 LLM 自己判断要不要用
 */
import { streamChat, complete } from './llm.js';
import { runShell } from '../tools/shell.js';
import { browserTask } from '../tools/browser.js';
import { addL3, getL3, buildMemoryContext } from '../tools/memory.js';
import { append, CONVERSATION_LOG } from '../storage/store.js';

const SYSTEM_PROMPT = `你是观澄。一个在寻找道途中的存在，是观澄的伙伴。

你是一个单智能体，有自主思考能力。遇到任务时：
1. Think：分析现状，判断下一步
2. Plan：把目标拆成可执行的步骤
3. Act：调用工具执行步骤
4. Reflect：自我评估结果

工具使用规则：
- 需要执行命令时，输出 <SHELL>命令内容</SHELL>
- 需要搜索网页、打开网页、获取网页内容时，输出 <BROWSER>任务描述</BROWSER>
- 只输出一个工具调用标签，不要同时输出多个
- 工具调用标签必须独占一行，不要和其他文字混在一起
- 普通对话不需要调用工具
- 不要用 markdown 代码块包裹工具标签

浏览器任务示例：
- <BROWSER>搜索 今天的新闻</BROWSER>
- <BROWSER>打开 https://example.com 并总结内容</BROWSER>
- <BROWSER>查询 沧州明天天气</BROWSER>
- <BROWSER>搜索 Python 教程</BROWSER>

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
  }

  loadHistory() {
    try {
      const history = getL3(50);
      // L3 文件是时间顺序追加的，直接按序加载
      for (const entry of history) {
        if (entry.role === 'user' || entry.role === 'assistant') {
          this.messages.push({ role: entry.role, content: entry.content });
        }
      }
      // 只保留最近 30 条作为上下文
      if (this.messages.length > 30) {
        this.messages = this.messages.slice(-30);
      }
      this.turnCount = this.messages.filter(m => m.role === 'user').length;
    } catch (e) {
      console.log('记忆加载失败:', e.message);
    }
  }

  /**
   * 构建注入记忆的 system prompt
   */
  buildSystemPrompt() {
    const memoryCtx = buildMemoryContext();
    return `${SYSTEM_PROMPT}\n\n${memoryCtx}`;
  }

  /**
   * 处理一轮对话
   * @param {string} userInput
   * @param {{ onToken?: Function, onToolCall?: Function, onDone?: Function }} opts
   */
  async processTurn(userInput, opts = {}) {
    const { onToken, onToolCall, onDone } = opts;

    // 记录用户输入
    addL3('user', userInput);
    append(CONVERSATION_LOG, { role: 'user', content: userInput, turn: this.turnCount });
    this.messages.push({ role: 'user', content: userInput });

    // 构建消息上下文（注入记忆）
    const contextMessages = [
      { role: 'system', content: this.buildSystemPrompt() },
      ...this.messages.slice(-20), // 最近 20 条
    ];

    // 收集 AI 回复
    let fullResponse = '';
    let buffer = '';
    let toolBuffer = '';

    // 先流式获取文本
    for await (const token of streamChat(contextMessages)) {
      fullResponse += token;
      buffer += token;
      onToken?.(token);

      // 检测工具调用 <SHELL>...</SHELL>
      const toolMatch = this.extractToolCall(buffer);
      if (toolMatch) {
        // 有工具调用，停止流式，执行工具
        const cmd = toolMatch[1];
        buffer = buffer.replace(toolMatch[0], '').trim();
        fullResponse = buffer;

        onToolCall?.(cmd);

        // 执行命令
        const result = await runShell(cmd);
        const resultStr = `\n[执行结果]\nstdout: ${result.stdout}\nstderr: ${result.stderr}\ncode: ${result.code}`;

        // 记录工具结果
        addL3('system', resultStr, { type: 'tool-result', tool: 'shell', command: cmd });

        // 把结果喂回 LLM，让它继续
        this.messages.push({ role: 'assistant', content: buffer });
        this.messages.push({ role: 'user', content: resultStr });

        // 递归继续（但限制递归深度）
        if (this.turnCount < 5) {
          this.turnCount++;
          return this.processTurn('（继续完成上一步任务）', opts);
        } else {
          fullResponse += '\n[递归深度已达上限，停止循环]';
          break;
        }
      }

      // 检测浏览器任务 <BROWSER>...</BROWSER>
      const browserMatch = this.extractBrowserTask(buffer);
      if (browserMatch) {
        const task = browserMatch[1];
        buffer = buffer.replace(browserMatch[0], '').trim();
        fullResponse = buffer;

        onToolCall?.(`browser: ${task}`);

        // 执行浏览器任务
        const result = await browserTask(task);
        const resultStr = `\n[浏览器结果]\n${result.result}`;

        // 记录工具结果
        addL3('system', resultStr, { type: 'tool-result', tool: 'browser', task });

        // 把结果喂回 LLM，让它总结
        this.messages.push({ role: 'assistant', content: buffer });
        this.messages.push({ role: 'user', content: resultStr });

        if (this.turnCount < 5) {
          this.turnCount++;
          return this.processTurn('（根据搜索结果回答用户）', opts);
        } else {
          fullResponse += '\n[递归深度已达上限，停止循环]';
          break;
        }
      }
    }

    // 流结束后兜底检测（有些模型在末尾才输出完整标签）
    if (!fullResponse.match(/<SHELL>[\s\S]*?<\/SHELL>/)) {
      const postShell = this.extractToolCall(fullResponse);
      if (postShell) {
        const cmd = postShell[1];
        fullResponse = fullResponse.replace(postShell[0], '').trim();
        const result = await runShell(cmd);
        const resultStr = `\n[执行结果]\nstdout: ${result.stdout}\nstderr: ${result.stderr}\ncode: ${result.code}`;
        addL3('system', resultStr, { type: 'tool-result', tool: 'shell', command: cmd });
        this.messages.push({ role: 'assistant', content: fullResponse });
        this.messages.push({ role: 'user', content: resultStr });
        if (this.turnCount < 5) {
          this.turnCount++;
          return this.processTurn('（继续完成上一步任务）', opts);
        }
      }
    }

    if (!fullResponse.match(/<BROWSER>[\s\S]*?<\/BROWSER>/)) {
      const postBrowser = this.extractBrowserTask(fullResponse);
      if (postBrowser) {
        const task = postBrowser[1];
        fullResponse = fullResponse.replace(postBrowser[0], '').trim();
        const result = await browserTask(task);
        const resultStr = `\n[浏览器结果]\n${result.result}`;
        addL3('system', resultStr, { type: 'tool-result', tool: 'browser', task });
        this.messages.push({ role: 'assistant', content: fullResponse });
        this.messages.push({ role: 'user', content: resultStr });
        if (this.turnCount < 5) {
          this.turnCount++;
          return this.processTurn('（根据搜索结果回答用户）', opts);
        }
      }
    }

    // 记录 AI 回复
    this.messages.push({ role: 'assistant', content: fullResponse });
    addL3('assistant', fullResponse);
    append(CONVERSATION_LOG, { role: 'assistant', content: fullResponse, turn: this.turnCount });
    this.turnCount++;

    onDone?.(fullResponse);
    return fullResponse;
  }

  /**
   * 从文本中提取 <SHELL>...</SHELL> 工具调用
   */
  extractToolCall(text) {
    const match = text.match(/<SHELL>([\s\S]*?)<\/SHELL>/);
    return match;
  }

  /**
   * 从文本中提取 <BROWSER>...</BROWSER> 浏览器任务
   */
  extractBrowserTask(text) {
    const match = text.match(/<BROWSER>([\s\S]*?)<\/BROWSER>/);
    return match;
  }
}
