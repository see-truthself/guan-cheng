/**
 * ContextBuilder —— 上下文预算装配（V7.1.5 Phase 3）
 *
 * 职责：决定这一轮"带什么进 prompt"——记忆召回收多少、要不要 warm-up。
 * persona.js 因此退回纯人格材料，不再自己偷偷读记忆（读取决策收归本模块）。
 *
 * 两条路：
 *   快路径（陪伴/闲聊）→ 只带用户画像，不召回经验教训与历史对话，不注入 warm-up
 *   深路径（研究/执行）→ 满配检索：画像 + 经验教训 + 相关对话
 *
 * 设计约束：recall() 的 maxChars 只约束 L3，L1/L2 走各自常量预算，
 * 所以"只留画像"必须靠 l2Limit=0 + l3Limit=0 显式关闭，光调 maxChars 是无效的。
 */

const memory = require('./memory/index.js');
const session = require('./session.js');

// 快路径只认这两类意图；其余（query / code / ...）一律走深路径
const LIGHT_INTENTS = new Set(['chat', 'comfort']);

const PROFILES = {
  light: { maxChars: 0, l2Limit: 0, l3Limit: 0, includeWarmUp: false },
  full: { maxChars: 1200, l2Limit: 10000, l3Limit: 10, includeWarmUp: true },
};

/**
 * 判定这一轮走快路还是深路。
 * @param {{focus?: string, intent?: string}} opts
 * @returns {'light'|'full'}
 */
function planPath({ focus = '闲聊', intent = 'chat' } = {}) {
  return (focus === '闲聊' && LIGHT_INTENTS.has(intent)) ? 'light' : 'full';
}

/**
 * 装配本轮上下文。
 * @param {object} opts
 * @param {string} opts.dataDir        数据目录
 * @param {string} [opts.userQuery]    用户输入（用于相关性召回）
 * @param {string} [opts.focus]        神聚焦点
 * @param {string} [opts.intent]       路由意图
 * @param {number} [opts.historyLen]   客户端带来的历史消息条数（>1 视为已带上下文）
 * @returns {{path: string, memCtx: string, warmUp: string, profile: object}}
 */
function buildContext({ dataDir, userQuery = '', focus = '闲聊', intent = 'chat', historyLen = 0 } = {}) {
  const path = planPath({ focus, intent });
  const profile = PROFILES[path];

  // warm-up 门（V7.1.5）：仅客户端没带历史（greeting / 刷新恢复轮）才注入；
  // 带历史就靠 messages.slice(-20)，不与近期对话重复。
  // 旧门槛 messages.length < 6 按条数判断，实测 100% 误注入。
  const hasQuery = Boolean(userQuery && String(userQuery).trim());
  const wantWarmUp = profile.includeWarmUp && historyLen <= 1 && hasQuery;

  const memCtx = memory.recall(dataDir, userQuery, {
    maxChars: profile.maxChars,
    l2Limit: profile.l2Limit,
    l3Limit: profile.l3Limit,
  });
  const warmUp = wantWarmUp ? session.getWarmUpContext(5, dataDir) : '';

  return { path, memCtx, warmUp, profile };
}

module.exports = { buildContext, planPath, PROFILES, LIGHT_INTENTS };
