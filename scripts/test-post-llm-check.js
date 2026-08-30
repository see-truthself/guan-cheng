/**
 * scripts/test-post-llm-check.js — lib/postLlmCheck.js 单测
 */

const assert = require('assert');
const { postLlmCheck, verboseLimit, VERBOSE_LIMITS } = require('../lib/postLlmCheck.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.log(`  ✗ ${name}: ${e.message}`); }
}

function run() {
  console.log('\n🔍 postLlmCheck.js 单测');

  test('正常回复无警告', () => {
    const r = postLlmCheck('嗯，来了。');
    assert.strictEqual(r.warning, false);
  });

  test('"作为AI" 硬性警告', () => {
    const r = postLlmCheck('作为AI，我觉得...');
    assert.strictEqual(r.warning, true);
    assert.strictEqual(r.label, 'self-dehumanize');
  });

  test('超长回复提醒（默认 400 字）', () => {
    const long = '这是一段很长的回复'.repeat(50);
    const r = postLlmCheck(long);
    assert.strictEqual(r.warning, true);
    assert.strictEqual(r.label, 'verbose');
  });

  test('创作意图放行长回复（≤1500 字不报警）', () => {
    // 800 字：超过默认 400，但创作意图应放行
    const writing = '观澄评你这篇写得不错，思路清晰，但有几个地方可以更紧。'.repeat(30); // 约 900 字
    assert.ok(writing.length > 400, '测试文本应超过默认阈值');
    assert.ok(writing.length <= VERBOSE_LIMITS.create, '测试文本应在创作阈值内');
    const r = postLlmCheck(writing, { intent: 'create' });
    assert.strictEqual(r.warning, false, '创作意图下 800 字不应判 verbose');
  });

  test('分析意图放行长回复', () => {
    const analysis = '你问为什么，我想分几个层面说。'.repeat(40); // 约 700 字
    assert.ok(analysis.length > 400 && analysis.length <= VERBOSE_LIMITS.analyze);
    const r = postLlmCheck(analysis, { intent: 'analyze' });
    assert.strictEqual(r.warning, false);
  });

  test('闲聊意图保持克制（>400 字仍报警）', () => {
    const chat = '闲聊里突然长篇大论'.repeat(60); // 约 600 字
    assert.ok(chat.length > 400);
    const r = postLlmCheck(chat, { intent: 'chat' });
    assert.strictEqual(r.warning, true);
    assert.strictEqual(r.label, 'verbose');
  });

  test('语音模式更严（>200 字报警）', () => {
    const voice = '语音里说了一长串'.repeat(30); // 约 240 字
    assert.ok(voice.length > 200 && voice.length < 400);
    const r = postLlmCheck(voice, { mode: 'call' });
    assert.strictEqual(r.warning, true);
    assert.strictEqual(r.label, 'verbose');
  });

  test('创作意图超过 1500 字仍报警', () => {
    const tooLong = '写'.repeat(1600);
    const r = postLlmCheck(tooLong, { intent: 'create' });
    assert.strictEqual(r.warning, true);
    assert.strictEqual(r.label, 'verbose');
  });

  test('verboseLimit 查表', () => {
    assert.strictEqual(verboseLimit({}), 400);
    assert.strictEqual(verboseLimit({ intent: 'create' }), 1500);
    assert.strictEqual(verboseLimit({ intent: 'analyze' }), 1500);
    assert.strictEqual(verboseLimit({ intent: 'chat' }), 400);
    assert.strictEqual(verboseLimit({ intent: '未知' }), 400);
    assert.strictEqual(verboseLimit({ mode: 'call' }), 200);
    assert.strictEqual(verboseLimit({ mode: 'call', intent: 'create' }), 200); // 语音优先
  });

  test('口语陪练（oral 模式）放行长回复', () => {
    const oral = 'Let me explain this grammar point in detail, with several examples.'.repeat(8);
    assert.ok(oral.length > 400 && oral.length <= 1500);
    const r = postLlmCheck(oral, { mode: 'oral' });
    assert.strictEqual(r.warning, false, 'oral 模式下 600 字不应判 verbose');
  });

  test('口语陪练超过 1500 字仍报警', () => {
    const tooLong = 'explain'.repeat(400);
    assert.ok(tooLong.length > 1500);
    const r = postLlmCheck(tooLong, { mode: 'oral' });
    assert.strictEqual(r.warning, true);
    assert.strictEqual(r.label, 'verbose');
  });

  test('oral 模式优先于 intent', () => {
    assert.strictEqual(verboseLimit({ mode: 'oral', intent: 'chat' }), 1500);
  });

  test('"好问题" 开头提醒', () => {
    const r = postLlmCheck('好问题，我觉得...');
    assert.strictEqual(r.warning, true);
    assert.strictEqual(r.label, 'canned-opener');
  });

  test('空输入无警告', () => {
    assert.strictEqual(postLlmCheck('').warning, false);
    assert.strictEqual(postLlmCheck(null).warning, false);
  });

  test('"哈哈" 不触发警告——不是禁令', () => {
    const r = postLlmCheck('哈哈，有意思');
    assert.strictEqual(r.warning, false);
  });

  console.log(`\n  ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

if (require.main === module) run();
module.exports = { run };
