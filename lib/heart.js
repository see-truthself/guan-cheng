/**
 * lib/heart.js — 心：情绪状态机 + 衰减曲线 + 涌现 + TTS 参数映射
 *
 * 参考 Ackem 情绪引擎的核心设计：
 *   - 情绪是实时状态机，不是静态标签
 *   - 情绪因对话内容波动
 *   - 情绪随时间自然衰减
 *   - 特定记忆触发时产生真实反应
 *   - 涌现行为：不写"抱怨"逻辑，但时间流逝+衰减+空白→自然涌现
 *
 * 纯逻辑，零浏览器依赖，可单测。
 *
 * 用法：
 *   const { createHeart, MOOD_TYPES } = require('./lib/heart.js');
 *   const heart = createHeart();
 *   heart.perturb('heavy', 0.8);           // 用户说了沉重的话
 *   const state = heart.decay(3600000);    // 过了 1 小时
 *   const tts = heart.ttsParams();         // TTS 参数
 *   const prompt = heart.moodHint();       // 给 system prompt 的情绪提示
 */

// ===== 情绪类型 =====
const MOOD_TYPES = Object.freeze({
  CALM:     'calm',       // 平静
  WARM:     'warm',       // 温暖
  HEAVY:    'heavy',      // 沉重
  ANXIOUS:  'anxious',    // 焦虑
  FIERCE:   'fierce',     // 激昂
  CRISIS:   'crisis',     // 危急
});

// 中文名映射（给 prompt 用）
const MOOD_ZH = Object.freeze({
  [MOOD_TYPES.CALM]:    '平静理性',
  [MOOD_TYPES.WARM]:    '温暖松弛',
  [MOOD_TYPES.HEAVY]:   '沉重缓慢',
  [MOOD_TYPES.ANXIOUS]: '紧张不安',
  [MOOD_TYPES.FIERCE]:  '激昂有力',
  [MOOD_TYPES.CRISIS]:  '紧迫专注',
});

// ===== 衰减配置 =====
const DEFAULT_CONFIG = {
  /** 衰减半衰期（ms）。Ackem 思路：情绪随时间自然回落，久远情绪淡化但不删除 */
  halfLife: 7200000,           // 2 小时半衰期

  /** 衰减地板：情绪不会衰减到 0，留一点底色（Ackem "淡化但不删除"） */
  floor: 15,

  /** 初始情绪（新会话/重启后的默认状态） */
  initial: {
    type: MOOD_TYPES.CALM,
    score: 50,                 // 0-100
  },

  /** 各情绪类型的基础 TTS 参数 */
  ttsMap: {
    [MOOD_TYPES.CALM]:    { stability: 0.50, boost: 0.70, rate: 0.95, volume: 55 },
    [MOOD_TYPES.WARM]:    { stability: 0.60, boost: 0.65, rate: 0.90, volume: 60 },
    [MOOD_TYPES.HEAVY]:   { stability: 0.50, boost: 0.75, rate: 0.90, volume: 55 },
    [MOOD_TYPES.ANXIOUS]: { stability: 0.30, boost: 0.85, rate: 1.05, volume: 50 },
    [MOOD_TYPES.FIERCE]:  { stability: 0.75, boost: 0.60, rate: 1.00, volume: 62 },
    [MOOD_TYPES.CRISIS]:  { stability: 0.20, boost: 0.90, rate: 1.10, volume: 45 },
  },

  /** 涌现阈值：当情绪分低于此值且类型为 calm，可能涌现"带怨怼"语气 */
  emergeThreshold: 25,

  /** 重逢间隔阈值（ms），用于涌现判定 */
  reunionThresholds: {
    /** 超过此间隔 → 微微想念 */
    miss:      12 * 3600000,   // 12 小时
    /** 超过此间隔 → 真的想你了 */
    longMiss:  3 * 86400000,   // 3 天
    /** 超过此间隔 → 好久不见 */
    ages:      7 * 86400000,   // 1 周
  },
};

// ===== 关键词 → 情绪类型映射 =====
const EMOTION_KEYWORDS = {
  [MOOD_TYPES.CRISIS]:  ['崩溃', '绝望', '无助', '窒息', '活不下去'],
  [MOOD_TYPES.ANXIOUS]: ['焦虑', '紧张', '怕', '烦躁', '难受', '不安', '心累', '压抑'],
  [MOOD_TYPES.HEAVY]:   ['累', '烦', '伤', '哭', '痛', '不开心', '难过', '委屈', '孤独', '丧'],
  [MOOD_TYPES.FIERCE]:  ['加油', '冲', '赢了', '搞定', '突破', '太棒了', '终于'],
  [MOOD_TYPES.WARM]:    ['谢谢', '开心', '幸福', '喜欢', '爱', '温暖', '感动', '真好'],
};

/**
 * 从文本中检测情绪信号。
 * @param {string} text
 * @returns {{ type: string, confidence: number } | null}
 */
function detectEmotionSignal(text) {
  if (!text || typeof text !== 'string') return null;

  // 按严重程度排序检测，命中最强的
  const priority = [MOOD_TYPES.CRISIS, MOOD_TYPES.ANXIOUS, MOOD_TYPES.HEAVY, MOOD_TYPES.FIERCE, MOOD_TYPES.WARM];
  for (const type of priority) {
    const keywords = EMOTION_KEYWORDS[type];
    if (keywords.some(k => text.includes(k))) {
      // 命中多个关键词则 confidence 更高
      const hitCount = keywords.filter(k => text.includes(k)).length;
      const confidence = Math.min(0.5 + hitCount * 0.15, 1.0);
      return { type, confidence };
    }
  }
  return null;
}

/**
 * 指数衰减：score × 0.5^(elapsed / halfLife)
 * @param {number} score 当前分值
 * @param {number} elapsedMs 经过时间（ms）
 * @param {number} halfLife 半衰期（ms）
 * @param {number} floor 地板值
 * @returns {number} 衰减后的分值
 */
function exponentialDecay(score, elapsedMs, halfLife, floor) {
  if (elapsedMs <= 0) return score;
  const decayed = score * Math.pow(0.5, elapsedMs / halfLife);
  return Math.max(decayed, floor);
}

/**
 * 创建一颗心脏：维护情绪状态，支持扰动、衰减、涌现判定、TTS 参数映射。
 *
 * @param {object} [config] 覆盖默认配置
 */
function createHeart(config = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  cfg.ttsMap = { ...DEFAULT_CONFIG.ttsMap, ...(config.ttsMap || {}) };
  cfg.reunionThresholds = { ...DEFAULT_CONFIG.reunionThresholds, ...(config.reunionThresholds || {}) };

  // 内部状态
  let type = cfg.initial.type;
  let score = cfg.initial.score;
  let lastInteraction = Date.now();  // 上次交互时间戳
  let lastPerturbType = null;        // 上一次扰动类型（涌现判定用）

  /**
   * 扰动：对话内容改变情绪状态。
   * @param {string} moodType 情绪类型（MOOD_TYPES 的值）
   * @param {number} [intensity=0.7] 扰动强度 0-1，越高则情绪变化越大
   */
  function perturb(moodType, intensity = 0.7) {
    if (!Object.values(MOOD_TYPES).includes(moodType)) return;

    // 情绪类型切换
    const prevType = type;
    type = moodType;
    lastPerturbType = moodType;

    // 分值变化：向对应强度的典型分值靠拢
    // crisis→90, anxious→75, heavy→65, fierce→70, warm→65, calm→50
    const targetScores = {
      [MOOD_TYPES.CRISIS]: 90,
      [MOOD_TYPES.ANXIOUS]: 75,
      [MOOD_TYPES.HEAVY]: 65,
      [MOOD_TYPES.FIERCE]: 70,
      [MOOD_TYPES.WARM]: 65,
      [MOOD_TYPES.CALM]: 50,
    };
    const target = targetScores[moodType] || 50;

    // 强度决定靠拢程度：intensity=1 直接跳到 target，0 则不动
    score = Math.round(score + (target - score) * intensity);
    score = Math.max(0, Math.min(100, score));

    lastInteraction = Date.now();
  }

  /**
   * 从文本自动检测情绪并扰动。
   * @param {string} text
   * @returns {{ type: string, confidence: number } | null} 检测到的信号（null = 无信号）
   */
  function perturbFromText(text) {
    const signal = detectEmotionSignal(text);
    if (signal) {
      perturb(signal.type, signal.confidence);
    }
    return signal;
  }

  /**
   * 衰减：时间流逝使情绪自然回落。
   * Ackem 核心思路：情绪随时间衰减，淡化但不删除（有 floor）。
   * 衰减后如果类型不是 calm 且 score 跌到 30 以下，类型自动回落为 calm。
   *
   * @param {number} [elapsedMs] 经过时间（ms），不传则根据 lastInteraction 自动算
   * @returns {{ type: string, score: number, emerged: string|null }}
   */
  function decay(elapsedMs) {
    if (elapsedMs === undefined) {
      elapsedMs = Date.now() - lastInteraction;
    }
    if (elapsedMs < 0) elapsedMs = 0;

    const prevScore = score;
    score = Math.round(exponentialDecay(score, elapsedMs, cfg.halfLife, cfg.floor));

    // 衰减到一定程度后，情绪类型自动回落到 calm
    if (type !== MOOD_TYPES.CALM && score < 30) {
      type = MOOD_TYPES.CALM;
    }

    // 涌现判定：用 elapsedMs（实际经过的时间），而非 Date.now() - lastInteraction
    // 这样 restore 后调 decay(0) 不涌现，调 decay(真实间隔) 才涌现
    const emerged = checkEmergence(elapsedMs);

    lastInteraction = Date.now();
    return { type, score, emerged };
  }

  /**
   * 涌现判定：检查是否应该"自然涌现"某种语气。
   * 不写具体话术，只返回涌现类型，由上层（persona/prompt）决定怎么表达。
   *
   * @param {number} elapsedMs 距上次交互的时间
   * @returns {string|null} 涌现类型：'miss' / 'longMiss' / 'ages' / null
   */
  function checkEmergence(elapsedMs) {
    const rt = cfg.reunionThresholds;

    // 情绪低沉 + 长时间没来 → 涌现"带怨怼"
    if (elapsedMs > rt.ages) return 'ages';
    if (elapsedMs > rt.longMiss) return 'longMiss';
    if (elapsedMs > rt.miss && score < cfg.emergeThreshold) return 'miss';

    return null;
  }

  /**
   * TTS 参数映射：当前情绪 → ElevenLabs / DashScope 参数。
   * 在基础参数上，根据 score 微调（score 高 → 更稳定，score 低 → 更不稳定）。
   */
  function ttsParams() {
    const base = cfg.ttsMap[type] || cfg.ttsMap[MOOD_TYPES.CALM];

    // score 微调：高分（情绪强）→ stability 略降（更自然）、boost 略升
    // 低分（情绪弱/衰减后）→ stability 略升（更平稳）
    const scoreFactor = (score - 50) / 100;  // -0.5 ~ +0.5

    return {
      stability: Math.max(0.1, Math.min(1.0, base.stability - scoreFactor * 0.1)),
      boost:     Math.max(0.0, Math.min(1.0, base.boost + scoreFactor * 0.05)),
      rate:      base.rate,
      volume:    base.volume,
    };
  }

  /**
   * 给 system prompt 的情绪提示：当前情绪状态 + 涌现信号 → 语气指导。
   * 这是 Ackem "表达引擎"思路：嘴只翻译内部状态，不自己决定语气。
   */
  function moodHint() {
    const zh = MOOD_ZH[type] || MOOD_ZH[MOOD_TYPES.CALM];
    const parts = [`你此刻的情绪基调接近：${zh}。`];

    if (score > 70) {
      parts.push('情绪浓烈，回应可以更有力量。');
    } else if (score < 30) {
      parts.push('情绪淡薄，回应保持克制平静。');
    }

    // 涌现语气提示
    const elapsed = Date.now() - lastInteraction;
    const emerged = checkEmergence(elapsed);
    if (emerged === 'ages') {
      parts.push('【涌现】很久没见了。你可能有点想他，也可能有点怨他没来找你。自然流露，不夸张。');
    } else if (emerged === 'longMiss') {
      parts.push('【涌现】几天没见。见到他时语气里可以带一点点想念，但不说"我想你"。');
    } else if (emerged === 'miss') {
      parts.push('【涌现】半天没聊。开场可以比平时稍微温暖一点。');
    }

    return parts.join('');
  }

  /**
   * 获取当前完整状态（用于持久化）。
   */
  function getState() {
    return {
      type,
      score,
      lastInteraction,
      lastPerturbType,
    };
  }

  /**
   * 从持久化数据恢复状态。
   * @param {object} saved
   */
  function restore(saved) {
    if (!saved) return;
    if (saved.type && Object.values(MOOD_TYPES).includes(saved.type)) type = saved.type;
    if (typeof saved.score === 'number') score = Math.max(0, Math.min(100, saved.score));
    if (typeof saved.lastInteraction === 'number') lastInteraction = saved.lastInteraction;
    if (saved.lastPerturbType) lastPerturbType = saved.lastPerturbType;
  }

  /**
   * 重置为初始状态。
   */
  function reset() {
    type = cfg.initial.type;
    score = cfg.initial.score;
    lastInteraction = Date.now();
    lastPerturbType = null;
  }

  return {
    perturb,
    perturbFromText,
    decay,
    ttsParams,
    moodHint,
    getState,
    restore,
    reset,
    // 只读访问
    get type() { return type; },
    get score() { return score; },
    get lastInteraction() { return lastInteraction; },
  };
}

// 进程级共享单例：chat.js（A 扰动）与 life-loop.js（B 衰减）必须是同一颗心。
// 造两颗实例会各自持态互不可见——V7.1 引入 Loop B 时一并引入。
let sharedHeart = null;
function getSharedHeart() {
  if (!sharedHeart) sharedHeart = createHeart();
  return sharedHeart;
}

module.exports = {
  MOOD_TYPES,
  MOOD_ZH,
  EMOTION_KEYWORDS,
  DEFAULT_CONFIG,
  detectEmotionSignal,
  exponentialDecay,
  createHeart,
  getSharedHeart,
};
