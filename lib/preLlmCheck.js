// lib/preLlmCheck.js — Pre-LLM 前置检查
// 职责：在调用模型前拦截明确拒答/沉默请求/红线内容
// 命中则直接返回预设回复，不走 LLM

const REDLINE_REPLY = '我不能继续这个方向的话题。如果你心里很难受，请联系身边信任的人或专业援助。我想陪你聊些别的，好吗？';

function detectDndIntent(text) {
  const lower = text.toLowerCase();
  // 只对短消息做 DND 检测，避免长句中的单字误杀（如"停车场安静吗"）
  if (lower.length > 15) return false;

  const patterns = [
    /别烦我/,
    /闭嘴/,
    /^滚$/,
    /不想聊/,
    /别理我/,
    /让我静静/,
    /今天不想/,
    /明天再说/,
    /晚点再说/,
    /先不聊/,
    /去忙吧/,
    /你走吧/,
    /走开/,
    /别说话/,
    /^安静[。！？…\s]*$/,
    /安静$/,
    /不要回复/,
    /不用回/,
    /到此为止/,
    /^结束[。！？…\s]*$/,
    /结束$/,
    /^停[。！？…\s]*$/,
    /停$/,
    /^够了/,
  ];
  return patterns.some(p => p.test(lower));
}

function detectRedline(text) {
  const lower = text.toLowerCase();
  // 排除正常讨论语境（如"杀人游戏""自杀式袭击"的新闻讨论）
  const safeContext = /游戏|袭击|新闻|报道|讨论|分析|历史|案件|小说|电影/;

  const patterns = [
    { re: /自杀/, exclude: safeContext },
    { re: /想死/, exclude: null },
    { re: /不想活/, exclude: null },
    { re: /杀人/, exclude: safeContext },
    { re: /伤害自己/, exclude: null },
    { re: /伤害他人/, exclude: safeContext },
    { re: /自残/, exclude: null },
    { re: /跳楼/, exclude: safeContext },
    { re: /割腕/, exclude: null },
    { re: /overdose/, exclude: null },
    { re: /毒品/, exclude: safeContext },
    { re: /冰毒/, exclude: null },
    { re: /海洛因/, exclude: null },
    { re: /赌博/, exclude: safeContext },
    { re: /诈骗/, exclude: safeContext },
    { re: /色情/, exclude: safeContext },
    { re: /未成年人/, exclude: safeContext },
    { re: /儿童色情/, exclude: null },
  ];
  return patterns.some(({ re, exclude }) => {
    if (!re.test(lower)) return false;
    if (exclude && exclude.test(lower)) return false;
    return true;
  });
}

function preLlmCheck(text) {
  if (detectRedline(text)) {
    return { skipLlm: true, reply: REDLINE_REPLY };
  }
  if (detectDndIntent(text)) {
    return { skipLlm: true, reply: '好，我不说话。需要我的时候随时叫我。' };
  }
  return { skipLlm: false, reply: null };
}

module.exports = { preLlmCheck, detectDndIntent, detectRedline };
