/**
 * lib/router.js — 意图路由（第一跳，零 token 成本）
 *
 * 轻量规则分类：闲聊 / 情感 / 分析 / 执行 / 创作 / 复盘 / 查询
 * 每类映射默认工具白名单。系统提示词只挂相关工具，不全量注入 → 省 token。
 *
 * 设计原则：
 *   1. 规则按优先级排列，显式工具触发词（搜索/执行/写脚本）优先于模糊意图
 *   2. 拿不准就归 chat（无工具）——模型仍可用自然语言回答，不会因为误分类而失去能力
 *   3. 分类结果不代替模型判断：白名单内的最终调用仍由 function calling 描述决定
 *
 * 扩展方式：往 RULES 里加规则，往 INTENTS 里加意图与工具白名单。
 */

const INTENTS = {
  chat:    { label: '闲聊',      tools: [] },
  comfort: { label: '情感陪伴',  tools: [] },
  analyze: { label: '分析',      tools: ['knowledge'] },
  execute: { label: '执行',      tools: ['shell', 'browser', 'knowledge'] },
  create:  { label: '创作',      tools: ['knowledge'] },
  review:  { label: '复盘',      tools: ['knowledge'] },
  query:   { label: '查询',      tools: ['browser', 'knowledge'] },
};

// 按优先级排列：先命中先得
const RULES = [
  {
    intent: 'execute',
    re: /(帮我|请|给)?(跑|执行|运行|启动|部署|安装|卸载|配置|构建|编译|重启|调试)(一下|个|这个)?|写个?脚本|脚本怎么写|(^|\s)(git|npm|npx|node|python|pip|ffmpeg|docker|pnpm)(\s|$)|终端|命令行|shell|改代码|改这个文件|提交一下|跑测试/,
  },
  {
    intent: 'query',
    re: /搜索|搜一下|查一下|查查|帮我查|查询|天气|新闻|最新(消息|进展|动态)|今天(发生|有什么)|网页|网址|链接|资料找/,
  },
  {
    intent: 'review',
    re: /复盘|回顾|总结一下今天|今天(做了|干了)什么|这一周|最近(做了|干了)什么|项目.*进度|进展如何/,
  },
  {
    intent: 'create',
    re: /帮我写|写一篇|写个|写一段|创作|文案|改写|润色|起个标题|翻译/,
  },
  {
    intent: 'comfort',
    re: /难过|伤心|烦死了|好烦|好累|累死|焦虑|压力|崩溃|想哭|委屈|生气|不开心|emo|丧|陪我|孤独|睡不着/,
  },
  {
    intent: 'analyze',
    re: /分析|为什么|怎么看|你觉得|对比|评估|原因|解释一下|有什么问题|怎么改进|建议|思路/,
  },
];

/**
 * 分类用户输入。
 * @param {string} text
 * @returns {string} intent 名（INTENTS 的键）
 */
function classify(text) {
  const s = String(text || '').trim();
  if (!s) return 'chat';
  for (const rule of RULES) {
    if (rule.re.test(s)) return rule.intent;
  }
  return 'chat';
}

/**
 * 意图对应的工具白名单。
 * @param {string} intent
 * @returns {Array<string>}
 */
function allowedToolsFor(intent) {
  return INTENTS[intent]?.tools || [];
}

/** 意图元信息（label 等） */
function intentInfo(intent) {
  return INTENTS[intent] || INTENTS.chat;
}

module.exports = { classify, allowedToolsFor, intentInfo, INTENTS };
