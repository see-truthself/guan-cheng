/**
 * scripts/test-heart.js — lib/heart.js 单测
 *
 * 运行：node scripts/test-heart.js
 * 挂入烟测：由 smoke-test.js 调用 run()
 */

const assert = require('assert');
const {
  MOOD_TYPES,
  MOOD_ZH,
  EMOTION_KEYWORDS,
  detectEmotionSignal,
  exponentialDecay,
  createHeart,
} = require('../lib/heart.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}: ${e.message}`);
  }
}

function run() {
  console.log('\n🫀 heart.js 单测');

  // ===== detectEmotionSignal =====
  test('detectEmotionSignal: 危机关键词', () => {
    const r = detectEmotionSignal('我崩溃了，绝望');
    assert.strictEqual(r.type, MOOD_TYPES.CRISIS);
    assert.ok(r.confidence >= 0.5);
  });

  test('detectEmotionSignal: 焦虑关键词', () => {
    const r = detectEmotionSignal('最近很焦虑');
    assert.strictEqual(r.type, MOOD_TYPES.ANXIOUS);
  });

  test('detectEmotionSignal: 沉重关键词', () => {
    const r = detectEmotionSignal('好累啊');
    assert.strictEqual(r.type, MOOD_TYPES.HEAVY);
  });

  test('detectEmotionSignal: 温暖关键词', () => {
    const r = detectEmotionSignal('谢谢你，真温暖');
    assert.strictEqual(r.type, MOOD_TYPES.WARM);
  });

  test('detectEmotionSignal: 无信号返回 null', () => {
    assert.strictEqual(detectEmotionSignal('今天天气不错'), null);
    assert.strictEqual(detectEmotionSignal(''), null);
    assert.strictEqual(detectEmotionSignal(null), null);
  });

  test('detectEmotionSignal: 多关键词提高 confidence', () => {
    const r = detectEmotionSignal('崩溃绝望无助');
    assert.strictEqual(r.type, MOOD_TYPES.CRISIS);
    assert.ok(r.confidence > 0.6, `confidence=${r.confidence} 应 > 0.6`);
  });

  // ===== exponentialDecay =====
  test('exponentialDecay: 零时间不衰减', () => {
    assert.strictEqual(exponentialDecay(50, 0, 7200000, 15), 50);
  });

  test('exponentialDecay: 一个半衰期衰减到一半', () => {
    const result = exponentialDecay(80, 7200000, 7200000, 15);
    assert.ok(Math.abs(result - 40) < 1, `halfLife decay: ${result} ≈ 40`);
  });

  test('exponentialDecay: 不会低于地板值', () => {
    const result = exponentialDecay(50, 999999999, 7200000, 15);
    assert.ok(result >= 15, `floor: ${result} >= 15`);
  });

  // ===== createHeart =====
  test('createHeart: 初始状态', () => {
    const h = createHeart();
    assert.strictEqual(h.type, MOOD_TYPES.CALM);
    assert.strictEqual(h.score, 50);
  });

  test('createHeart: perturb 改变情绪', () => {
    const h = createHeart();
    h.perturb(MOOD_TYPES.HEAVY, 0.8);
    assert.strictEqual(h.type, MOOD_TYPES.HEAVY);
    assert.ok(h.score > 50, `score=${h.score} 应 > 50（向 65 靠拢）`);
  });

  test('createHeart: perturbFromText 自动检测并扰动', () => {
    const h = createHeart();
    const signal = h.perturbFromText('好烦好累');
    assert.ok(signal, '应检测到情绪信号');
    assert.strictEqual(h.type, MOOD_TYPES.HEAVY);
  });

  test('createHeart: perturbFromText 无信号不改变状态', () => {
    const h = createHeart();
    const signal = h.perturbFromText('今天吃了什么');
    assert.strictEqual(signal, null);
    assert.strictEqual(h.type, MOOD_TYPES.CALM);
  });

  test('createHeart: decay 衰减分值', () => {
    const h = createHeart();
    h.perturb(MOOD_TYPES.CRISIS, 1.0);
    const prevScore = h.score;
    const result = h.decay(7200000); // 2 小时
    assert.ok(result.score < prevScore, `score ${result.score} < ${prevScore}`);
  });

  test('createHeart: decay 足地板', () => {
    const h = createHeart();
    h.perturb(MOOD_TYPES.HEAVY, 0.5);
    const result = h.decay(999999999); // 超长时间
    assert.ok(result.score >= 15, `floor: ${result.score} >= 15`);
  });

  test('createHeart: decay 后类型自动回落到 calm', () => {
    const h = createHeart();
    h.perturb(MOOD_TYPES.ANXIOUS, 0.5);
    // 强制 score 低再衰减
    const result = h.decay(999999999);
    assert.strictEqual(result.type, MOOD_TYPES.CALM);
  });

  test('createHeart: ttsParams 返回有效参数', () => {
    const h = createHeart();
    const params = h.ttsParams();
    assert.ok(typeof params.stability === 'number');
    assert.ok(typeof params.rate === 'number');
    assert.ok(typeof params.volume === 'number');
    assert.ok(params.stability >= 0 && params.stability <= 1);
    assert.ok(params.rate > 0);
  });

  test('createHeart: ttsParams 随情绪类型变化', () => {
    const h = createHeart();
    const calmParams = h.ttsParams();
    h.perturb(MOOD_TYPES.CRISIS, 1.0);
    const crisisParams = h.ttsParams();
    // crisis 应该比 calm 的 stability 更低
    assert.ok(crisisParams.stability < calmParams.stability,
      `crisis stability=${crisisParams.stability} < calm=${calmParams.stability}`);
  });

  test('createHeart: promptHint 返回非空字符串', () => {
    const h = createHeart();
    const hint = h.promptHint();
    assert.ok(typeof hint === 'string' && hint.length > 0);
    assert.ok(hint.includes('平静理性'));
  });

  // ===== 涌现 =====
  test('createHeart: 涌现 — 长时间未见', () => {
    const h = createHeart({ reunionThresholds: { miss: 1000, longMiss: 5000, ages: 10000 } });
    // 直接传 elapsedMs = 12 小时
    const result = h.decay(43200000);
    assert.strictEqual(result.emerged, 'ages');
  });

  test('createHeart: 涌现 — 短时间未见不涌现', () => {
    const h = createHeart();
    const result = h.decay(60000); // 1 分钟
    assert.strictEqual(result.emerged, null);
  });

  test('createHeart: 涌现 — 半天+低情绪 → miss', () => {
    const h = createHeart({ reunionThresholds: { miss: 100, longMiss: 999999, ages: 9999999 } });
    // 先扰动到低情绪
    h.perturb(MOOD_TYPES.CALM, 0);
    h.restore({ type: MOOD_TYPES.CALM, score: 20, lastInteraction: Date.now(), lastPerturbType: null });
    // elapsedMs 超过 miss(100) 但不超过 longMiss(999999)
    const result = h.decay(5000);
    assert.strictEqual(result.emerged, 'miss');
  });

  // ===== 持久化 =====
  test('createHeart: getState / restore 往返', () => {
    const h1 = createHeart();
    h1.perturb(MOOD_TYPES.WARM, 0.9);
    const saved = h1.getState();

    const h2 = createHeart();
    h2.restore(saved);
    assert.strictEqual(h2.type, MOOD_TYPES.WARM);
    assert.strictEqual(h2.score, saved.score);
  });

  test('createHeart: reset 回到初始状态', () => {
    const h = createHeart();
    h.perturb(MOOD_TYPES.CRISIS, 1.0);
    h.reset();
    assert.strictEqual(h.type, MOOD_TYPES.CALM);
    assert.strictEqual(h.score, 50);
  });

  // ===== 自定义配置 =====
  test('createHeart: 自定义半衰期', () => {
    const h = createHeart({ halfLife: 3600000 }); // 1 小时半衰期
    h.perturb(MOOD_TYPES.HEAVY, 1.0);
    const prev = h.score;
    // 1 小时后应衰减到约一半
    h.decay(3600000);
    // 不精确判定（因为 decay 还会改 type），只确认衰减了
    assert.ok(h.score < prev || h.type === MOOD_TYPES.CALM);
  });

  // ===== 汇总 =====
  console.log(`\n  ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

// 直接运行
if (require.main === module) run();

module.exports = { run };
