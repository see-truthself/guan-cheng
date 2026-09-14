/**
 * lib/harness/mcp.js — MCP (Model Context Protocol) 服务器加载器
 *
 * 职责：读 data/mcp-config.json → stdio 连接各 MCP 服务器 → 把远程工具
 * 包成 harness Tool（mcp__<server>__<tool> 命名）注册进注册表。
 * 之后 agent 的 function calling / 白名单 / 执行调度全部复用现有 harness 机制。
 *
 * 设计约束：
 *   - require 本模块零副作用：SDK 用动态 import()，没装 SDK 也只影响 loadMcpTools
 *   - 单个服务器失败只跳过自己，绝不拖垮启动
 *   - 每次调用带超时（默认 30s），MCP 工具卡死不许拖垮一轮对话
 *   - 意图挂载：server.intents 决定哪些意图能用这组工具；"*" 表示全意图
 *   - token 经济：每轮挂载的 MCP 工具总数封顶 MAX_TOOLS_PER_TURN
 *
 * 配置格式（data/mcp-config.json）：
 *   { "servers": [{ name, enabled, command, args, env,
 *                   includeTools?: string[], intents?: string[], timeoutMs? }] }
 */
const fs = require('fs');
const path = require('path');
const harness = require('./index.js');
const Tool = require('./tools/_base.js');

const CONFIG_PATH = path.join(__dirname, '..', '..', 'data', 'mcp-config.json');
const DEFAULT_CALL_TIMEOUT_MS = 30000;
const DEFAULT_CONNECT_TIMEOUT_MS = 15000;
const MAX_TOOLS_PER_TURN = 10;

/** 已连接的服务器：{ serverName, client, config } */
const connected = [];
const failedServers = [];
let loaded = false;

function loadConfig() {
  try {
    const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
    if (!Array.isArray(config.servers)) return { servers: [] };
    return config;
  } catch {
    return { servers: [] };
  }
}

/**
 * agent 传入的 input 字符串 → MCP 工具的 arguments 对象。
 * 模型按工具真实 schema 发参时是 JSON 串；发裸字符串时包成 { input }。
 */
function toArguments(input) {
  if (typeof input !== 'string' || !input.trim()) return {};
  try {
    const parsed = JSON.parse(input);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    return { input };
  } catch {
    return { input };
  }
}

class McpTool extends Tool {
  constructor(serverName, def, client, timeoutMs) {
    super();
    this.serverName = serverName;
    this.mcpName = def.name; // MCP 侧原始工具名
    // 基类的 name/description/inputSchema 是只读 getter，实例覆盖须走 defineProperty
    Object.defineProperty(this, 'name', { value: `mcp__${serverName}__${def.name}` });
    Object.defineProperty(this, 'description', { value: `[${serverName}] ${def.description || def.name}`.slice(0, 300) });
    this.client = client;
    this.timeoutMs = timeoutMs || DEFAULT_CALL_TIMEOUT_MS;
    if (def.inputSchema && typeof def.inputSchema === 'object') {
      Object.defineProperty(this, 'inputSchema', { value: def.inputSchema });
    }
  }

  async run(input) {
    const args = toArguments(input);
    let timer = null;
    try {
      const result = await Promise.race([
        this.client.callTool({ name: this.mcpName, arguments: args }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`超时（${this.timeoutMs}ms）`)), this.timeoutMs);
        }),
      ]);
      const content = result?.content;
      if (Array.isArray(content)) {
        const text = content.filter(c => c?.type === 'text').map(c => c.text).join('\n');
        if (text) return text.slice(0, 4000);
      }
      return JSON.stringify(result ?? {}).slice(0, 2000);
    } catch (e) {
      return `[错误] MCP 工具 ${this.mcpName} 调用失败: ${e.message}`;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

/**
 * 连接所有启用的 MCP 服务器并注册工具。幂等（force 可重跑）。
 * @returns {{ servers: number, tools: number, failed: string[] }}
 */
async function loadMcpTools(options = {}) {
  if (loaded && !options.force) return summary();
  loaded = true;
  failedServers.length = 0;

  // MCP 注册会让注册表非空，先保证基础工具在（agent 的惰性加载靠注册表判空会被骗过）
  harness.loadTools();

  const config = options.config || loadConfig();
  const servers = config.servers.filter(s => s.enabled !== false);
  const failed = [];
  if (servers.length === 0) return summary(failed);

  let Client, StdioClientTransport;
  try {
    ({ Client } = await import('@modelcontextprotocol/sdk/client/index.js'));
    ({ StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js'));
  } catch (e) {
    console.warn('[mcp] SDK 未安装，跳过 MCP 加载:', e.message);
    return summary(failed.concat('sdk-missing'));
  }

  for (const server of servers) {
    try {
      const transport = new StdioClientTransport({
        command: server.command,
        args: server.args || [],
        env: { ...process.env, ...(server.env || {}) },
      });
      const client = new Client({ name: 'guancheng-harness', version: '1.0.0' });
      const withTimeout = (p) => Promise.race([
        p,
        new Promise((_, reject) => setTimeout(
          () => reject(new Error(`连接超时（${DEFAULT_CONNECT_TIMEOUT_MS}ms）`)), DEFAULT_CONNECT_TIMEOUT_MS)),
      ]);
      await withTimeout(client.connect(transport));
      const { tools } = await withTimeout(client.listTools());

      const include = Array.isArray(server.includeTools) ? new Set(server.includeTools) : null;
      const wrapped = (tools || [])
        .filter(t => !include || include.has(t.name))
        .map(t => harness.registerTool(new McpTool(server.name, t, client, server.timeoutMs)));

      connected.push({ serverName: server.name, client, config: server });
      console.log(`[mcp] ${server.name}: 挂载 ${wrapped.length}/${(tools || []).length} 个工具`);
    } catch (e) {
      console.error(`[mcp] 服务器 ${server.name} 连接失败（跳过）:`, e.message);
      failed.push(server.name);
      failedServers.push(server.name);
    }
  }
  return summary(failed);
}

/** MCP 接入状态（/api/mcp 用）：已连接服务器、工具名、失败名单 */
function describe() {
  return {
    servers: connected.map(entry => ({
      name: entry.serverName,
      intents: entry.config.intents || ['*'],
      tools: harness.list()
        .filter(t => t instanceof McpTool && t.serverName === entry.serverName)
        .map(t => t.name),
    })),
    failed: [...failedServers],
  };
}

function summary(failed = []) {
  const tools = harness.list().filter(t => t instanceof McpTool).length;
  return { servers: connected.length, tools, failed };
}

/**
 * 当前意图可用的 MCP 工具名（已封顶 MAX_TOOLS_PER_TURN，控制 schema token）。
 * entries 参数供测试注入，生产走模块内 connected。
 */
function toolNamesForIntent(intent, entries = connected) {
  const names = [];
  for (const entry of entries) {
    const intents = entry.config.intents || ['*'];
    if (!intents.includes('*') && !intents.includes(intent)) continue;
    for (const t of harness.list()) {
      if (t instanceof McpTool && t.serverName === entry.serverName) names.push(t.name);
    }
    if (names.length >= MAX_TOOLS_PER_TURN) break;
  }
  return names.slice(0, MAX_TOOLS_PER_TURN);
}

/** 关闭所有 MCP 连接（进程退出前的尽力而为） */
async function closeAll() {
  for (const entry of connected) {
    try { await entry.client.close(); } catch { /* 尽力而为 */ }
  }
  connected.length = 0;
  loaded = false;
}

// 服务进程被终止时别留下孤儿 MCP 子进程（Windows 上 stdio 断开即退出）
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.once(sig, () => { closeAll().finally(() => process.exit(0)); });
}

module.exports = {
  McpTool,
  loadMcpTools,
  toolNamesForIntent,
  describe,
  closeAll,
  toArguments,
  CONFIG_PATH,
  MAX_TOOLS_PER_TURN,
};
