/**
 * scripts/test-eye.js — 眼（lib/senses/eye.js）单测
 *
 * 覆盖：帧内容判定 / 帧差 / 出现 / 离开 / 持续动 / 静坐 / 无事件 / 第一帧不判定 / reset
 *
 * 独立运行：node scripts/test-eye.js
 * 也作为 smoke 的一项（testEye）被 scripts/smoke-test.js 调用。
 */
const assert = require('assert');
const path = require('path');
const { EVENTS, frameHasContent, frameDiff, createEye } = require(path.join(__dirname, '..', 'lib', 'senses', 'eye.js'));

// 构造 RGBA 帧：width*height 像素，可指定亮度
function makeFrame(len, brightness = 0) {
  const data = new Uint8ClampedArray(len * 4);
  for (let i = 0; i < len; i++) {
    data[i * 4] = brightness;
    data[i * 4 + 1] = brightness;
    data[i * 4 + 2] = brightness;
    data[i * 4 + 3] = 255;
  }
  return data;
}

function testFrameHasContent() {
  // 全黑 → 无内容
  assert.strictEqual(frameHasContent(makeFrame(1024, 0)), false);
  // 全亮 → 有内容
  assert.strictEqual(frameHasContent(makeFrame(1024, 200)), true);
  // 空数据 → 无内容
  assert.strictEqual(frameHasContent(new Uint8ClampedArray(0)), false);
  assert.strictEqual(frameHasContent(null), false);
}

function testFrameDiff() {
  const a = makeFrame(1024, 0);
  const b = makeFrame(1024, 200);
  // 相同帧 → 差 0
  assert.strictEqual(frameDiff(a, makeFrame(1024, 0)), 0);
  // 不同帧 → 差 > 0（每 64 字节采样一个 R 通道，1024*4/64 = 64 个采样点 × 200）
  assert.strictEqual(frameDiff(a, b), 64 * 200);
  // 长度不等 → 取较短，不抛错
  assert.strictEqual(frameDiff(a, makeFrame(100, 0)), 0);
  assert.strictEqual(frameDiff(null, b), 0);
}

function testAppeared() {
  const eye = createEye();
  // 第一帧：只记录不判定
  assert.strictEqual(eye.observe(makeFrame(1024, 0)).event, EVENTS.NO_CHANGE);
  assert.strictEqual(eye.present, false);
  // 第二帧：有运动 → 有人出现
  const r = eye.observe(makeFrame(1024, 200));
  assert.strictEqual(r.event, EVENTS.APPEARED);
  assert.strictEqual(r.present, true);
  assert.strictEqual(eye.present, true);
}

function testLeft() {
  const eye = createEye();
  eye.observe(makeFrame(1024, 0));          // 帧1 无运动无内容
  const appeared = eye.observe(makeFrame(1024, 200)); // 帧2 出现
  assert.strictEqual(appeared.event, EVENTS.APPEARED);
  // 帧3 静止（与帧2 相同）→ 之前有人现在无运动 → 离开
  const left = eye.observe(makeFrame(1024, 200));
  assert.strictEqual(left.event, EVENTS.LEFT);
  assert.strictEqual(left.present, false);
}

function testMoving() {
  const eye = createEye();
  eye.observe(makeFrame(1024, 0));
  eye.observe(makeFrame(1024, 200));       // 出现
  // 持续运动：亮度变化 → 有人且在动
  const r = eye.observe(makeFrame(1024, 100));
  assert.strictEqual(r.event, EVENTS.MOVING);
  assert.strictEqual(r.present, true);
}

function testStillPresent() {
  const eye = createEye();
  eye.observe(makeFrame(1024, 0));          // 帧1 无内容
  // 帧2 无运动但帧有内容（亮度从 0 突跳到 200 会判运动，所以这里用两帧都亮但无差异的场景）
  // 正确构造：先让 eye 从未见过「有人」，再喂一帧「有内容但无运动」。
  // 做法：reset 后第一帧就是亮的（记录），第二帧仍亮（无运动但有内容）→ 静坐。
  const eye2 = createEye();
  eye2.observe(makeFrame(1024, 200));       // 帧1 亮（记录，不判定）
  const r = eye2.observe(makeFrame(1024, 200)); // 帧2 无运动但有内容 → 静坐
  assert.strictEqual(r.event, EVENTS.STILL_PRESENT);
  assert.strictEqual(r.present, true);
}

function testNoChangeWhenEmpty() {
  const eye = createEye();
  eye.observe(makeFrame(1024, 0));
  // 两帧都全黑：无运动、无内容、无人 → 无事件
  const r = eye.observe(makeFrame(1024, 0));
  assert.strictEqual(r.event, EVENTS.NO_CHANGE);
  assert.strictEqual(r.present, false);
}

function testFirstFrameNoJudgement() {
  const eye = createEye();
  // 第一帧即使全亮也不判定（需要两帧才能算差异）
  const r = eye.observe(makeFrame(1024, 200));
  assert.strictEqual(r.event, EVENTS.NO_CHANGE);
  assert.strictEqual(eye.present, false);
}

function testReset() {
  const eye = createEye();
  eye.observe(makeFrame(1024, 0));
  eye.observe(makeFrame(1024, 200));       // present = true
  assert.strictEqual(eye.present, true);
  eye.reset();
  assert.strictEqual(eye.present, false);
  // reset 后第一帧重新只记录
  assert.strictEqual(eye.observe(makeFrame(1024, 200)).event, EVENTS.NO_CHANGE);
}

function testCustomThreshold() {
  // 低阈值：小幅运动也判为运动
  const sensitive = createEye({ motionThreshold: 1 });
  sensitive.observe(makeFrame(1024, 0));
  assert.strictEqual(sensitive.observe(makeFrame(1024, 10)).event, EVENTS.APPEARED);
  // 高阈值：小幅运动判为无运动（但帧有内容 → 静坐）
  const strict = createEye({ motionThreshold: 999999 });
  strict.observe(makeFrame(1024, 0));
  assert.strictEqual(strict.observe(makeFrame(1024, 200)).event, EVENTS.STILL_PRESENT);
}

function run() {
  const tests = [
    testFrameHasContent,
    testFrameDiff,
    testAppeared,
    testLeft,
    testMoving,
    testStillPresent,
    testNoChangeWhenEmpty,
    testFirstFrameNoJudgement,
    testReset,
    testCustomThreshold,
  ];
  for (const t of tests) {
    t();
    console.log(`  ok - ${t.name}`);
  }
  console.log('eye 全部通过');
}

if (require.main === module) {
  run();
}

module.exports = { run };
