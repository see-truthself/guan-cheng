/**
 * scripts/test-rhythm.js — 对话节奏（public/js/rhythm.js）单测
 *
 * 覆盖：感叹/自言自语 → 沉默；没说完 → 听；浓情绪 → 听；深夜 → 沉默；
 * 提问 → 说；沉默未达标 → 听；陈述句+沉默 → ask_llm；纯函数。
 *
 * 独立运行：node scripts/test-rhythm.js
 * 也作为 smoke 的一项（testRhythm）被 scripts/smoke-test.js 调用。
 */
const assert = require('assert');
const path = require('path');
const {
  ACTIONS,
  isExclamation,
  isIncomplete,
  isQuestion,
  hasIntenseEmotion,
  isQuietNight,
  decideRhythm,
} = require(path.join(__dirname, '..', 'public', 'js', 'rhythm.js'));

const A = ACTIONS;

function testIsExclamation() {
  assert.strictEqual(isExclamation('唉'), true);
  assert.strictEqual(isExclamation('哈哈'), true);
  assert.strictEqual(isExclamation('卧槽'), true);
  assert.strictEqual(isExclamation('好'), true);
  assert.strictEqual(isExclamation('嗯。'), true);
  assert.strictEqual(isExclamation('今天天气不错'), false);
  assert.strictEqual(isExclamation('我想了很久这件事'), false);
  assert.strictEqual(isExclamation(''), false);
  assert.strictEqual(isExclamation(null), false);
}

function testIsIncomplete() {
  assert.strictEqual(isIncomplete('我最近在想'), true);          // 无句末标点
  assert.strictEqual(isIncomplete('然后'), false);              // 太短不判
  assert.strictEqual(isIncomplete('我觉得这件事'), true);        // 无标点
  assert.strictEqual(isIncomplete('我觉得这件事。'), false);     // 有句号
  assert.strictEqual(isIncomplete('然后我就去了'), true);        // 连接词结尾
  assert.strictEqual(isIncomplete('你说得对'), true);            // 无标点
  assert.strictEqual(isIncomplete('嗯'), false);                 // 太短
}

function testIsQuestion() {
  assert.strictEqual(isQuestion('你觉得呢？'), true);
  assert.strictEqual(isQuestion('你今天怎么样'), true);
  assert.strictEqual(isQuestion('为什么这样说'), true);
  assert.strictEqual(isQuestion('我今天去了公园。'), false);
  assert.strictEqual(isQuestion(''), false);
}

function testHasIntenseEmotion() {
  assert.strictEqual(hasIntenseEmotion('我很难受'), true);
  assert.strictEqual(hasIntenseEmotion('真的要崩溃了'), true);
  assert.strictEqual(hasIntenseEmotion('今天天气不错。'), false);
  assert.strictEqual(hasIntenseEmotion(''), false);
}

function testIsQuietNight() {
  assert.strictEqual(isQuietNight(23, { quietNightStart: 23, quietNightEnd: 7 }), true);
  assert.strictEqual(isQuietNight(2, { quietNightStart: 23, quietNightEnd: 7 }), true);
  assert.strictEqual(isQuietNight(14, { quietNightStart: 23, quietNightEnd: 7 }), false);
  assert.strictEqual(isQuietNight(8, { quietNightStart: 23, quietNightEnd: 7 }), false);
}

function testDecideExclamation() {
  const d = decideRhythm({ lastUserText: '唉', lastRole: 'user', silenceMs: 20000, hour: 14 });
  assert.strictEqual(d.action, A.STAY_SILENT);
  assert.strictEqual(d.reason, 'exclamation');
}

function testDecideIncomplete() {
  const d = decideRhythm({ lastUserText: '我最近一直在想', lastRole: 'user', silenceMs: 20000, hour: 14 });
  assert.strictEqual(d.action, A.LISTEN);
  assert.strictEqual(d.reason, 'incomplete_sentence');
}

function testDecideIntenseEmotion() {
  const d = decideRhythm({ lastUserText: '我真的很难受。', lastRole: 'user', silenceMs: 20000, hour: 14 });
  assert.strictEqual(d.action, A.LISTEN);
  assert.strictEqual(d.reason, 'intense_emotion');
}

function testDecideConsecutiveEmotion() {
  const d = decideRhythm({ lastUserText: '今天还行。', lastRole: 'user', silenceMs: 20000, hour: 14, consecutiveUserCount: 3 });
  assert.strictEqual(d.action, A.LISTEN);
  assert.strictEqual(d.reason, 'intense_emotion');
}

function testDecideQuietNight() {
  const d = decideRhythm({ lastUserText: '今天去了公园。', lastRole: 'user', silenceMs: 20000, hour: 23 });
  assert.strictEqual(d.action, A.STAY_SILENT);
  assert.strictEqual(d.reason, 'quiet_night');
}

function testDecideQuestion() {
  const d = decideRhythm({ lastUserText: '你觉得怎么样？', lastRole: 'user', silenceMs: 20000, hour: 14 });
  assert.strictEqual(d.action, A.SPEAK);
  assert.strictEqual(d.reason, 'question_expects_reply');
}

function testDecideSilenceNotReached() {
  const d = decideRhythm({ lastUserText: '今天去了公园。', lastRole: 'user', silenceMs: 5000, hour: 14 });
  assert.strictEqual(d.action, A.LISTEN);
  assert.strictEqual(d.reason, 'silence_not_reached');
}

function testDecideAmbiguousStatement() {
  // 陈述句 + 沉默够久 + 白天 → 模糊地带，交 LLM
  const d = decideRhythm({ lastUserText: '今天去了公园。', lastRole: 'user', silenceMs: 20000, hour: 14 });
  assert.strictEqual(d.action, A.ASK_LLM);
  assert.strictEqual(d.reason, 'ambiguous_statement');
}

function testDecideNoUserMessage() {
  const d = decideRhythm({ lastUserText: '', lastRole: 'assistant', silenceMs: 20000, hour: 14 });
  assert.strictEqual(d.action, A.LISTEN);
  assert.strictEqual(d.reason, 'no_user_message');
}

function testDecideQuestionOverridesNight() {
  // 深夜但用户在提问 → 仍然该回应（提问优先于深夜沉默）
  const d = decideRhythm({ lastUserText: '你睡了吗？', lastRole: 'user', silenceMs: 20000, hour: 23 });
  assert.strictEqual(d.action, A.SPEAK);
  assert.strictEqual(d.reason, 'question_expects_reply');
}

function run() {
  const tests = [
    testIsExclamation,
    testIsIncomplete,
    testIsQuestion,
    testHasIntenseEmotion,
    testIsQuietNight,
    testDecideExclamation,
    testDecideIncomplete,
    testDecideIntenseEmotion,
    testDecideConsecutiveEmotion,
    testDecideQuietNight,
    testDecideQuestion,
    testDecideSilenceNotReached,
    testDecideAmbiguousStatement,
    testDecideNoUserMessage,
    testDecideQuestionOverridesNight,
  ];
  for (const t of tests) {
    t();
    console.log(`  ok - ${t.name}`);
  }
  console.log('rhythm 全部通过');
}

if (require.main === module) {
  run();
}

module.exports = { run };
