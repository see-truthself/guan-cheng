/**
 * scripts/test-time.js — lib/time.js 单测
 *
 * 运行：node scripts/test-time.js
 * 挂入烟测：由 smoke-test.js 调用 run()
 */

const assert = require('assert');
const {
  PERIODS,
  SPECIAL_DATES,
  classifyPeriod,
  classifySpecialDay,
  createTime,
} = require('../lib/time.js');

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
  console.log('\n🕐 time.js 单测');

  // ===== classifyPeriod =====
  test('classifyPeriod: 各时段', () => {
    assert.strictEqual(classifyPeriod(0), PERIODS.LATE);
    assert.strictEqual(classifyPeriod(3), PERIODS.LATE);
    assert.strictEqual(classifyPeriod(6), PERIODS.DAWN);
    assert.strictEqual(classifyPeriod(10), PERIODS.MORNING);
    assert.strictEqual(classifyPeriod(13), PERIODS.NOON);
    assert.strictEqual(classifyPeriod(16), PERIODS.AFTERNOON);
    assert.strictEqual(classifyPeriod(20), PERIODS.EVENING);
    assert.strictEqual(classifyPeriod(23), PERIODS.LATE);
  });

  test('classifyPeriod: 边界值', () => {
    assert.strictEqual(classifyPeriod(5), PERIODS.DAWN);
    assert.strictEqual(classifyPeriod(9), PERIODS.MORNING);
    assert.strictEqual(classifyPeriod(12), PERIODS.NOON);
    assert.strictEqual(classifyPeriod(14), PERIODS.AFTERNOON);
    assert.strictEqual(classifyPeriod(18), PERIODS.EVENING);
    assert.strictEqual(classifyPeriod(22), PERIODS.LATE);
  });

  // ===== classifySpecialDay =====
  test('classifySpecialDay: 已知日期', () => {
    assert.strictEqual(classifySpecialDay(1, 1), '元旦');
    assert.strictEqual(classifySpecialDay(10, 1), '国庆节');
    assert.strictEqual(classifySpecialDay(5, 1), '劳动节');
  });

  test('classifySpecialDay: 普通日期返回 null', () => {
    assert.strictEqual(classifySpecialDay(3, 15), null);
    assert.strictEqual(classifySpecialDay(8, 27), null);
  });

  // ===== createTime =====
  test('createTime: period 返回正确结构', () => {
    const fixedNow = () => new Date('2026-08-27T15:00:00').getTime(); // 下午3点，周四
    const t = createTime({}, fixedNow);
    const ctx = t.period();
    assert.strictEqual(ctx.period, PERIODS.AFTERNOON);
    assert.strictEqual(ctx.hour, 15);
    assert.strictEqual(ctx.isWeekend, false);
    assert.strictEqual(ctx.specialDay, null);
  });

  test('createTime: period 周末判定', () => {
    // 2026-08-29 是周六
    const fixedNow = () => new Date('2026-08-29T10:00:00').getTime();
    const t = createTime({}, fixedNow);
    const ctx = t.period();
    assert.strictEqual(ctx.isWeekend, true);
  });

  test('createTime: period 注入 Date 对象', () => {
    const t = createTime();
    const ctx = t.period(new Date('2026-01-01T10:00:00')); // 元旦上午
    assert.strictEqual(ctx.specialDay, '元旦');
    assert.strictEqual(ctx.period, PERIODS.MORNING);
  });

  // ===== reunionGap =====
  test('createTime: reunionGap 计算分钟', () => {
    const baseMs = new Date('2026-08-27T15:00:00').getTime();
    const lastActive = new Date('2026-08-27T14:00:00').getTime(); // 1小时前
    const t = createTime({}, () => baseMs);
    const gap = t.reunionGap(lastActive);
    assert.ok(Math.abs(gap - 60) < 0.1, `reunionGap=${gap} ≈ 60`);
  });

  test('createTime: reunionGap 无记录返回 Infinity', () => {
    const t = createTime();
    assert.strictEqual(t.reunionGap(0), Infinity);
    assert.strictEqual(t.reunionGap(null), Infinity);
  });

  // ===== reunionType =====
  test('createTime: reunionType 超过30分钟', () => {
    const baseMs = new Date('2026-08-27T15:00:00').getTime();
    const lastActive = new Date('2026-08-27T14:00:00').getTime(); // 1小时前
    const t = createTime({}, () => baseMs);
    assert.strictEqual(t.reunionType(lastActive), 'greeting');
  });

  test('createTime: reunionType 超过3天', () => {
    const baseMs = new Date('2026-08-27T15:00:00').getTime();
    const lastActive = new Date('2026-08-20T15:00:00').getTime(); // 7天前
    const t = createTime({}, () => baseMs);
    assert.strictEqual(t.reunionType(lastActive), 'longTime');
  });

  test('createTime: reunionType 刚聊过', () => {
    const baseMs = new Date('2026-08-27T15:00:00').getTime();
    const lastActive = new Date('2026-08-27T14:50:00').getTime(); // 10分钟前
    const t = createTime({}, () => baseMs);
    assert.strictEqual(t.reunionType(lastActive), null);
  });

  // ===== shouldSpeak =====
  test('createTime: shouldSpeak 正在生成 → 不搭话', () => {
    const t = createTime();
    const r = t.shouldSpeak({ generating: true });
    assert.strictEqual(r.should, false);
    assert.strictEqual(r.reason, 'generating');
  });

  test('createTime: shouldSpeak 不在通话 → 不搭话', () => {
    const t = createTime();
    const r = t.shouldSpeak({ inCall: false });
    assert.strictEqual(r.should, false);
  });

  test('createTime: shouldSpeak 非活跃时段 → 不搭话', () => {
    const t = createTime();
    const r = t.shouldSpeak({ currentHour: 3 }); // 凌晨3点，不在任何窗口
    assert.strictEqual(r.should, false);
    assert.strictEqual(r.reason, 'outside_active_window');
  });

  test('createTime: shouldSpeak 太快再次搭话 → 不搭话', () => {
    const t = createTime();
    t.markProactive(); // 刚搭过
    const r = t.shouldSpeak({ currentHour: 10 });
    assert.strictEqual(r.should, false);
    assert.strictEqual(r.reason, 'too_soon');
  });

  test('createTime: shouldSpeak 用户还在活跃 → 不搭话', () => {
    const baseMs = new Date('2026-08-27T15:00:00').getTime();
    const t = createTime({ proactiveMinInterval: 0 }, () => baseMs);
    const r = t.shouldSpeak({
      currentHour: 10,
      lastUserActivityMs: baseMs - 10000, // 10秒前还活跃
    });
    assert.strictEqual(r.should, false);
    assert.strictEqual(r.reason, 'user_still_active');
  });

  test('createTime: shouldSpeak 条件全满足 → 可以搭话', () => {
    const baseMs = new Date('2026-08-27T15:00:00').getTime();
    const t = createTime({ proactiveMinInterval: 0 }, () => baseMs);
    const r = t.shouldSpeak({
      currentHour: 10,
      lastUserActivityMs: baseMs - 60000, // 60秒前活跃，超过30秒阈值
    });
    assert.strictEqual(r.should, true);
  });

  // ===== promptHint =====
  test('createTime: promptHint 返回非空字符串', () => {
    const t = createTime();
    const hint = t.promptHint();
    assert.ok(typeof hint === 'string' && hint.length > 0);
  });

  test('createTime: promptHint 深夜语气', () => {
    const fixedNow = () => new Date('2026-08-27T23:00:00').getTime();
    const t = createTime({}, fixedNow);
    const hint = t.promptHint();
    assert.ok(hint.includes('深夜'));
    assert.ok(hint.includes('放轻'));
  });

  test('createTime: promptHint 重逢提示', () => {
    const baseMs = new Date('2026-08-27T15:00:00').getTime();
    const lastActive = new Date('2026-08-20T15:00:00').getTime(); // 7天前
    const t = createTime({}, () => baseMs);
    const hint = t.promptHint(lastActive);
    assert.ok(hint.includes('好久不见'));
  });

  // ===== markProactive =====
  test('createTime: markProactive 更新时间戳', () => {
    const baseMs = 1000000;
    const t = createTime({}, () => baseMs);
    assert.strictEqual(t.lastProactiveMs, 0);
    t.markProactive();
    assert.strictEqual(t.lastProactiveMs, baseMs);
  });

  // ===== 汇总 =====
  console.log(`\n  ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

// 直接运行
if (require.main === module) run();

module.exports = { run };
