/**
 * lib/daily-rhythm.js — 日节律：早间规划 + 晚间复盘
 *
 * 人脑原理：
 *   早上起来 → "今天该干点啥？" → 看项目状态 + 昨日未完成 + 习惯惯例
 *   晚上睡前 → "今天干了点啥？" → 回顾对话 + 提炼经验 + 更新项目 + 写反思
 *
 * 这是观澄"有节奏地活着"的核心——不是被动应答，而是主动规划与反思。
 *
 * 用法：
 *   const rhythm = require('./lib/daily-rhythm.js');
 *   const morning = rhythm.morningBrief(dataDir);  // → { summary, todos, greeting }
 *   const evening = rhythm.eveningReview(dataDir);  // → { summary, insights, projectUpdate }
 */

const fs = require('fs');
const path = require('path');
const memory = require('./memory/index.js');
const projectState = require('./project-state.js');
const flashIdeas = require('./flash-ideas.js');
const { createTime } = require('./time.js');

const timeSense = createTime();

// ===== 早间规划 =====

/**
 * 生成早间简报：项目状态 + 待消化闪念 + 今日惯例
 * @param {string} dataDir
 * @returns {{ summary: string, sections: object, greetingHint: string }}
 */
function morningBrief(dataDir) {
  const ctx = timeSense.period();
  const sections = {};

  // 1. 项目状态
  const proj = projectState.getStatus(dataDir);
  if (proj.current && proj.current.status !== 'done') {
    sections.project = proj.current;
  }

  // 2. 待消化闪念
  const freshFlash = flashIdeas.list(dataDir, { status: 'fresh', limit: 5 });
  if (freshFlash.length > 0) {
    sections.flashIdeas = freshFlash;
  }

  // 3. 高重要性 L2（最近的经验，提醒自己）
  const l2 = memory.getL2(dataDir, { limit: 10 });
  const important = l2.filter(w => (w.importance || 50) >= 70);
  if (important.length > 0) {
    sections.importantWisdom = important.slice(0, 3);
  }

  // 4. 问候语提示（给 LLM 用的上下文）
  const parts = [];
  if (sections.project) {
    const p = sections.project;
    parts.push(`他正在做「${p.name}」(${p.status})`);
    if (p.blockers?.length) parts.push(`卡在：${p.blockers.join('、')}`);
    if (p.nextSteps?.length) parts.push(`下一步：${p.nextSteps.join('、')}`);
  }
  if (freshFlash.length > 0) {
    parts.push(`他有${freshFlash.length}个闪念待消化`);
  }

  const greetingHint = parts.length > 0
    ? `【早间简报】${parts.join('。')}。可以自然地提及这些，像朋友早上碰面聊起近况。`
    : '';

  const summary = parts.length > 0
    ? `早间简报（${ctx.period}）：${parts.join('；')}`
    : `早安。${ctx.period}。`;

  return { summary, sections, greetingHint };
}

// ===== 晚间复盘 =====

/**
 * 生成晚间复盘：今日对话精华 + L2 候选提炼 + 项目状态更新建议
 * @param {string} dataDir
 * @returns {{ summary: string, candidates: Array, projectSuggestion: object|null }}
 */
function eveningReview(dataDir) {
  const sections = {};
  const candidates = [];

  // 1. 今日对话回顾
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayMs = today.getTime();

  const recentL3 = memory.getL3(dataDir, 50);
  const todayEvents = recentL3.filter(e => (e.timestamp || 0) >= todayMs);

  if (todayEvents.length > 0) {
    sections.todayConversation = {
      count: todayEvents.length,
      userMessages: todayEvents.filter(e => e.role === 'user').length,
      assistantMessages: todayEvents.filter(e => e.role === 'assistant').length,
    };
  }

  // 2. 闪念过期清理（选择性遗忘）
  const expiredFlash = flashIdeas.expireOld(dataDir);
  if (expiredFlash > 0) {
    sections.flashExpired = expiredFlash;
  }

  // 3. 项目状态检查：current 是 blocked 且超过 3 天 → 建议更新
  const proj = projectState.getStatus(dataDir);
  if (proj.current && proj.current.status === 'blocked') {
    const blockedDays = (Date.now() - (proj.current.updatedAt || Date.now())) / 86400000;
    if (blockedDays > 3) {
      sections.projectBlocked = {
        name: proj.current.name,
        blockedDays: Math.round(blockedDays),
      };
      candidates.push({
        type: 'project_check',
        content: `${proj.current.name} 已卡住 ${Math.round(blockedDays)} 天，需要看看卡点是否还在`,
        source: 'project',
      });
    }
  }

  // 4. 高频未入库主题（mentionCount 高但还没进 L2 的，提示提炼）
  const l2 = memory.getL2(dataDir, { limit: 20 });
  const highMention = l2.filter(w => (w.mentionCount || 0) >= 3 && (w.importance || 50) < 80);
  if (highMention.length > 0) {
    sections.highMentionTopics = highMention.map(w => ({
      content: w.content.slice(0, 60),
      mentionCount: w.mentionCount,
    }));
  }

  // 组装总结
  const parts = [];
  if (sections.todayConversation) {
    const tc = sections.todayConversation;
    parts.push(`今天聊了${tc.count}轮（你${tc.userMessages}句，观澄${tc.assistantMessages}句）`);
  }
  if (expiredFlash > 0) {
    parts.push(`${expiredFlash}个闪念过期遗忘`);
  }
  if (sections.projectBlocked) {
    parts.push(`${sections.projectBlocked.name}卡了${sections.projectBlocked.blockedDays}天`);
  }

  const summary = parts.length > 0
    ? `晚间复盘：${parts.join('；')}`
    : '今天安静。';

  const reviewHint = parts.length > 0
    ? `【晚间复盘】${parts.join('。')}。可以用一两句自然地总结今天，像朋友睡前闲聊。`
    : '';

  return { summary, sections, candidates, reviewHint };
}

module.exports = {
  morningBrief,
  eveningReview,
};
