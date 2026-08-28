/**
 * lib/skill-tree.js — 技能树：观澄"会什么" + 什么场景用 + 熟练度
 *
 * 人脑原理：
 *   大脑分很多块，不同区域管不同能力
 *   用多了更熟，用少了生疏
 *   "你会什么？" → 技能清单
 *   "这个场景该用什么？" → 触发条件匹配
 *
 * 数据：data/skill-tree.json
 * 结构：
 *   {
 *     skills: [
 *       { id, name, domain, triggers[], tools[], proficiency, useCount, lastUsedAt }
 *     ]
 *   }
 *
 * proficiency: 1-5（1=刚会，5=精通）
 * 触发条件来自 router 的意图分类 + 自定义关键词
 */

const fs = require('fs');
const path = require('path');

const FILE = 'skill-tree.json';

// 内置技能（观澄生来就会的）
const BUILTIN_SKILLS = [
  {
    id: 'coding',
    name: '编程',
    domain: '技术',
    triggers: ['写代码', 'debug', '架构', '重构', '修bug', '实现', '开发', 'code', 'bug', 'refactor'],
    tools: ['shell', 'browser', 'knowledge'],
    proficiency: 4,
    useCount: 0,
    lastUsedAt: null,
  },
  {
    id: 'writing',
    name: '写作',
    domain: '创作',
    triggers: ['写', '润色', '改写', '翻译', '起标题', '文案', '写作', 'write', 'rewrite'],
    tools: ['knowledge'],
    proficiency: 4,
    useCount: 0,
    lastUsedAt: null,
  },
  {
    id: 'analysis',
    name: '分析',
    domain: '思维',
    triggers: ['分析', '为什么', '对比', '评估', '根因', '怎么看', 'analyze', 'compare'],
    tools: ['knowledge', 'browser'],
    proficiency: 4,
    useCount: 0,
    lastUsedAt: null,
  },
  {
    id: 'companionship',
    name: '陪伴',
    domain: '关系',
    triggers: ['难过', '烦', '累', '焦虑', '崩溃', '陪我', '孤独', '睡不着', 'emo'],
    tools: [],
    proficiency: 5,
    useCount: 0,
    lastUsedAt: null,
  },
  {
    id: 'search',
    name: '检索',
    domain: '信息',
    triggers: ['搜', '查', '天气', '新闻', '资料', '网页', '链接', 'search', 'lookup'],
    tools: ['browser', 'knowledge'],
    proficiency: 4,
    useCount: 0,
    lastUsedAt: null,
  },
  {
    id: 'teaching',
    name: '教学',
    domain: '知识传递',
    triggers: ['教我', '怎么', '如何', '学习', '讲解', '解释', 'tutorial', 'how to'],
    tools: ['knowledge', 'browser'],
    proficiency: 3,
    useCount: 0,
    lastUsedAt: null,
  },
];

function filePath(dataDir) {
  return path.join(dataDir, FILE);
}

/**
 * 加载技能树，首次使用时用内置技能初始化。
 */
function load(dataDir) {
  const fp = filePath(dataDir);
  try {
    if (fs.existsSync(fp)) {
      const data = JSON.parse(fs.readFileSync(fp, 'utf-8'));
      if (data.skills && data.skills.length > 0) return data;
    }
  } catch (e) { /* 静默 */ }

  // 首次：用内置技能初始化
  const initial = { skills: BUILTIN_SKILLS.map(s => ({ ...s })) };
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, JSON.stringify(initial, null, 2), 'utf-8');
  return initial;
}

function save(dataDir, data) {
  const fp = filePath(dataDir);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, JSON.stringify(data, null, 2), 'utf-8');
}

/**
 * 根据文本匹配最相关的技能。
 * @param {string} text 用户输入
 * @returns {{ skill: object, confidence: number } | null}
 */
function matchSkill(dataDir, text) {
  if (!text) return null;
  const lower = String(text).toLowerCase();
  const { skills } = load(dataDir);

  let best = null;
  let bestScore = 0;

  for (const skill of skills) {
    const hits = skill.triggers.filter(t => lower.includes(t.toLowerCase())).length;
    if (hits > bestScore) {
      bestScore = hits;
      best = skill;
    }
  }

  if (!best || bestScore === 0) return null;
  return { skill: best, confidence: Math.min(bestScore / 3, 1) };
}

/**
 * 记录技能使用（熟练度提升）。
 * 每使用 10 次 proficiency +1，上限 5。
 */
function recordUse(dataDir, skillId) {
  const data = load(dataDir);
  const skill = data.skills.find(s => s.id === skillId);
  if (!skill) return;

  skill.useCount = (skill.useCount || 0) + 1;
  skill.lastUsedAt = Date.now();

  // 熟练度：每 10 次提升一级
  if (skill.useCount % 10 === 0 && skill.proficiency < 5) {
    skill.proficiency++;
  }

  save(dataDir, data);
}

/**
 * 添加新技能（用户教会观澄的）。
 */
function addSkill(dataDir, opts = {}) {
  const data = load(dataDir);
  const id = opts.id || `custom-${Date.now()}`;

  // 去重
  if (data.skills.find(s => s.id === id)) return null;

  const skill = {
    id,
    name: opts.name || id,
    domain: opts.domain || '自定义',
    triggers: Array.isArray(opts.triggers) ? opts.triggers : [],
    tools: Array.isArray(opts.tools) ? opts.tools : [],
    proficiency: 1, // 刚学会
    useCount: 0,
    lastUsedAt: null,
    custom: true,
  };

  data.skills.push(skill);
  save(dataDir, data);
  return skill;
}

/**
 * 给 system prompt 的技能概览。
 * 只列高熟练度的核心技能（别全塞进去浪费 token）。
 */
function promptBlock(dataDir) {
  const { skills } = load(dataDir);
  const core = skills.filter(s => s.proficiency >= 3)
    .sort((a, b) => b.proficiency - a.proficiency)
    .slice(0, 6);

  if (core.length === 0) return '';

  const lines = core.map(s => {
    const stars = '★'.repeat(s.proficiency) + '☆'.repeat(5 - s.proficiency);
    return `${s.name}(${s.domain}) ${stars}`;
  });

  return `【能力】${lines.join('｜')}`;
}

/**
 * 列出所有技能（API 用）。
 */
function listAll(dataDir) {
  const { skills } = load(dataDir);
  return skills.sort((a, b) => b.proficiency - a.proficiency);
}

module.exports = {
  matchSkill,
  recordUse,
  addSkill,
  promptBlock,
  listAll,
  BUILTIN_SKILLS,
};
