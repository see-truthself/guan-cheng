/**
 * lib/time.js — 时间感：时段判定 + 重逢间隔 + 沉默检测 + 主动搭话策略
 *
 * 参考 Ackem 时间感知层：
 *   - 每条记忆带时间戳
 *   - 记录交互间隔（上次出现是什么时候）
 *   - 时间流逝影响情绪状态和态度
 *   - 长时间无交互 → 再次出现时语气不同
 *
 * 纯逻辑，零浏览器依赖，可单测。
 *
 * 用法：
 *   const { createTime, PERIODS } = require('./lib/time.js');
 *   const time = createTime();
 *   const ctx = time.period();                        // { period, hour, isWeekend, specialDay }
 *   const reunion = time.reunionGap(lastActiveMs);    // 分钟数
 *   const should = time.shouldSpeak(opts);            // 该不该主动搭话
 *   const hint = time.promptHint();                   // 给 system prompt 的时间提示
 */

// ===== 时段 =====
const PERIODS = Object.freeze({
  DAWN:      '凌晨',   // 5-9
  MORNING:   '早上',   // 9-12
  NOON:      '中午',   // 12-14
  AFTERNOON: '下午',   // 14-18
  EVENING:   '晚上',   // 18-22
  LATE:      '深夜',   // 22-5
});

// ===== 特殊日期（月-日 → 名称）=====
const SPECIAL_DATES = Object.freeze({
  '01-01': '元旦',
  '02-14': '情人节',
  '05-01': '劳动节',
  '05-04': '青年节',
  '06-01': '儿童节',
  '10-01': '国庆节',
  '12-25': '圣诞节',
});

// ===== 默认配置 =====
const DEFAULT_CONFIG = {
  /** 主动搭话的活跃时段（小时） */
  activeWindows: [
    { start: 8, end: 12 },
    { start: 14, end: 22 },
  ],

  /** 沉默阈值（ms）：超过此时间没说话 → 可以主动开口 */
  silenceThreshold: 30000,       // 30 秒

  /** 主动搭话最小间隔（ms）：两次搭话之间至少间隔这么久 */
  proactiveMinInterval: 15000,   // 15 秒

  /** 重逢阈值（分钟） */
  reunionThresholds: {
    /** 超过此间隔 → 简短重逢问候 */
    greeting: 30,                // 30 分钟
    /** 超过此间隔 → "好久不见" 级别 */
    longTime: 3 * 24 * 60,       // 3 天
  },
};

/**
 * 判定时段。
 * @param {number} hour 0-23
 * @returns {string} PERIODS 的值
 */
function classifyPeriod(hour) {
  if (hour >= 5 && hour < 9)  return PERIODS.DAWN;
  if (hour >= 9 && hour < 12) return PERIODS.MORNING;
  if (hour >= 12 && hour < 14) return PERIODS.NOON;
  if (hour >= 14 && hour < 18) return PERIODS.AFTERNOON;
  if (hour >= 18 && hour < 22) return PERIODS.EVENING;
  return PERIODS.LATE;
}

/**
 * 判定特殊日期。
 * @param {number} month 1-12
 * @param {number} date 1-31
 * @returns {string|null}
 */
function classifySpecialDay(month, date) {
  const key = `${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
  return SPECIAL_DATES[key] || null;
}

/**
 * 创建时间感模块。
 *
 * @param {object} [config] 覆盖默认配置
 * @param {function} [nowProvider] 注入 Date.now()，方便测试
 */
function createTime(config = {}, nowProvider = null) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  cfg.activeWindows = config.activeWindows || DEFAULT_CONFIG.activeWindows;
  cfg.reunionThresholds = { ...DEFAULT_CONFIG.reunionThresholds, ...(config.reunionThresholds || {}) };

  const now = nowProvider || (() => Date.now());

  /** 上次主动搭话的时间戳 */
  let lastProactiveMs = 0;

  /**
   * 获取当前时段信息。
   * @param {Date} [dateObj] 注入日期，方便测试
   */
  function period(dateObj) {
    const d = dateObj || new Date(now());
    const hour = d.getHours();
    const weekday = d.getDay();
    const month = d.getMonth() + 1;
    const date = d.getDate();

    return {
      period: classifyPeriod(hour),
      hour,
      isWeekend: weekday === 0 || weekday === 6,
      specialDay: classifySpecialDay(month, date),
      dateKey: `${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`,
    };
  }

  /**
   * 计算重逢间隔（分钟）。
   * @param {number} lastActiveMs 上次活跃的时间戳（ms），null/0 表示无记录
   * @returns {number} 分钟数，Infinity 表示无记录
   */
  function reunionGap(lastActiveMs) {
    if (!lastActiveMs) return Infinity;
    return (now() - lastActiveMs) / 60000;
  }

  /**
   * 判定重逢类型。
   * @param {number} lastActiveMs
   * @returns {'greeting'|'longTime'|null}
   */
  function reunionType(lastActiveMs) {
    const minutes = reunionGap(lastActiveMs);
    const rt = cfg.reunionThresholds;
    if (minutes > rt.longTime) return 'longTime';
    if (minutes > rt.greeting) return 'greeting';
    return null;
  }

  /**
   * 判定该不该主动搭话。
   * @param {object} opts
   * @param {number} [opts.currentHour] 当前小时（不传则自动取）
   * @param {boolean} [opts.inCall=true] 是否在通话中
   * @param {boolean} [opts.generating=false] 是否正在生成回复
   * @param {number} [opts.lastUserActivityMs] 用户最后活动时间戳
   * @returns {{ should: boolean, reason: string }}
   */
  function shouldSpeak(opts = {}) {
    const {
      currentHour,
      inCall = true,
      generating = false,
      lastUserActivityMs,
    } = opts;

    // 正在生成 → 不打断
    if (generating) return { should: false, reason: 'generating' };

    // 不在通话中 → 不搭话
    if (!inCall) return { should: false, reason: 'not_in_call' };

    // 时段检查
    const hour = currentHour !== undefined ? currentHour : new Date(now()).getHours();
    const inWindow = cfg.activeWindows.some(w => hour >= w.start && hour < w.end);
    if (!inWindow) return { should: false, reason: 'outside_active_window' };

    // 间隔检查：两次搭话不能太密
    const elapsed = now() - lastProactiveMs;
    if (elapsed < cfg.proactiveMinInterval) {
      return { should: false, reason: 'too_soon' };
    }

    // 沉默检查：用户沉默超过阈值
    if (lastUserActivityMs) {
      const silence = now() - lastUserActivityMs;
      if (silence < cfg.silenceThreshold) {
        return { should: false, reason: 'user_still_active' };
      }
    }

    return { should: true, reason: 'silence_and_in_window' };
  }

  /**
   * 标记已主动搭话。
   */
  function markProactive() {
    lastProactiveMs = now();
  }

  /**
   * 给 system prompt 的时间提示。
   * Ackem 思路：时间影响语气。深夜不说"加油"，凌晨不吵人。
   * @param {number} [lastActiveMs] 上次活跃时间，用于重逢提示
   */
  function promptHint(lastActiveMs) {
    const ctx = period();
    const parts = [`现在是${ctx.period}，${ctx.isWeekend ? '周末' : '工作日'}。`];

    // 时段语气指导
    if (ctx.period === PERIODS.LATE) {
      parts.push('深夜了。语气放轻，别太长。');
    } else if (ctx.period === PERIODS.DAWN) {
      parts.push('天刚亮。简洁温柔。');
    } else if (ctx.period === PERIODS.EVENING) {
      parts.push('晚上了。可以松弛一点。');
    }

    // 特殊日期
    if (ctx.specialDay) {
      parts.push(`今天是${ctx.specialDay}。`);
    }

    // 重逢提示
    if (lastActiveMs) {
      const rType = reunionType(lastActiveMs);
      if (rType === 'longTime') {
        parts.push('好久不见。自然表达，不刻意。');
      } else if (rType === 'greeting') {
        parts.push('有一会儿没聊了。');
      }
    }

    return parts.join('');
  }

  return {
    period,
    reunionGap,
    reunionType,
    shouldSpeak,
    markProactive,
    promptHint,
    // 只读
    get lastProactiveMs() { return lastProactiveMs; },
  };
}

module.exports = {
  PERIODS,
  SPECIAL_DATES,
  DEFAULT_CONFIG,
  classifyPeriod,
  classifySpecialDay,
  createTime,
};
