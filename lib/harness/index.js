/**
 * lib/harness/index.js — 工具注册表 + 自动发现 + Prompt 生成 + 调度
 *
 * 用法：
 *   const harness = require('./lib/harness');
 *   harness.loadTools();                        // 自动扫描 tools/ 目录
 *   harness.registerTool(myTool);               // 或手动注册
 *   const prompt = harness.buildToolPrompt();   // 注入 system prompt
 *   const call = harness.extractTagCall(text);  // 从 LLM 输出提取工具调用
 *   const result = await harness.execute(name, input); // 执行工具
 */
const path = require('path');
const fs = require('fs');

const TOOLS_DIR = path.join(__dirname, 'tools');
const registry = new Map();

// ── 自动发现 ──

function loadTools() {
  if (!fs.existsSync(TOOLS_DIR)) return registry;

  const files = fs.readdirSync(TOOLS_DIR);
  for (const f of files) {
    if (!f.endsWith('.js') || f.startsWith('_')) continue; // 跳过 _base.js
    try {
      const toolPath = path.join(TOOLS_DIR, f);
      // 清除缓存以支持热加载（开发时有用）
      delete require.cache[require.resolve(toolPath)];
      const tool = require(toolPath);
      if (tool && tool.name) {
        registry.set(tool.name, tool);
      }
    } catch (e) {
      console.error(`[harness] 加载工具失败: ${f} — ${e.message}`);
    }
  }
  return registry;
}

// ── 手动注册 ──

function registerTool(tool) {
  if (!tool || !tool.name) throw new Error('工具必须有 name');
  registry.set(tool.name, tool);
  return tool;
}

function unregisterTool(name) {
  return registry.delete(name);
}

// ── 查询 ──

function get(name) {
  return registry.get(name);
}

function list(allowedNames) {
  const tools = [...registry.values()];
  if (!Array.isArray(allowedNames)) return tools;
  const allowed = new Set(allowedNames);
  return tools.filter(tool => allowed.has(tool.name));
}

// ── Prompt 生成 ──

function buildToolPrompt(allowedNames) {
  const tools = list(allowedNames);
  if (tools.length === 0) return '';

  const lines = tools.map(t =>
    `- ${t.tag}：${t.description}。格式：<${t.tag}>参数</${t.tag}>，独占一行`
  );

  return [
    '【可用工具】',
    ...lines,
    '需要信息或执行操作时调用工具；不需要就不调用；一次只调用一个。',
    '调用后根据工具结果继续，直到可以回答用户。',
  ].join('\n');
}

// ── 文本标签提取（通用，替代硬编码正则）──

function extractTagCall(text, allowedNames) {
  for (const tool of list(allowedNames)) {
    const call = tool.parseFromText(text);
    if (call) return call;
  }
  return null;
}

// ── 统一调度（永不抛异常）──

function normalizeResult(result) {
  if (typeof result === 'string') return { content: result, sources: [] };
  if (result && typeof result.content === 'string') {
    return { content: result.content, sources: Array.isArray(result.sources) ? result.sources : [] };
  }
  return { content: String(result || ''), sources: [] };
}

async function executeDetailed(name, input, allowedNames) {
  if (Array.isArray(allowedNames) && !allowedNames.includes(name)) {
    return { content: `[错误] 当前对话不允许使用工具: ${name}`, sources: [] };
  }
  const tool = get(name);
  if (!tool) return { content: `[错误] 未知工具: ${name}`, sources: [] };

  try {
    return normalizeResult(await tool.run(input));
  } catch (e) {
    return { content: `[错误] 工具 ${name} 执行失败: ${e.message}`, sources: [] };
  }
}

async function execute(name, input, allowedNames) {
  return (await executeDetailed(name, input, allowedNames)).content;
}

// ── 原生 function calling 格式 ──

function buildOpenAITools(allowedNames) {
  return list(allowedNames).map(t => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
    },
  }));
}

module.exports = {
  loadTools,
  registerTool,
  unregisterTool,
  get,
  list,
  buildToolPrompt,
  extractTagCall,
  execute,
  executeDetailed,
  buildOpenAITools,
};
