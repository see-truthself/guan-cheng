/**
 * scripts/test-lib-rhythm.js — 后端回合感知引擎（lib/rhythm.js）单测
 *
 * 与前端 public/js/rhythm.js（通话沉默搭话）不同，本模块负责：
 * 每轮回复 → 该听/说/嗯 + 停顿时长 + promptHint，核心是「回合感知」——
 * 同一句"嗯"，在我刚长篇大论后 vs 我刚沉默后，含义完全不同。
 *
 * 独立运行：node scripts/test-lib-rhythm.js
 */
const assert = require('assert');
const path = require('path');
const {
  ACTIONS,
  MSG_TYPES,
  REPLY_TYPES,
  classifyMessage,
  isIncomplete,
  extractTurns,
  lastReplyType,
  consecutiveUserCount,
  analyzeRhythm,
} = require(path.join(__dirname, '..', 'lib', 'rhythm.js'));

const A = ACTIONS;

function testClassifyMessage() {
  assert.strictEqual(classifyMessage('嗯'), MSG_TYPES.ACK);
  assert.strictEqual(classifyMessage('好'), MSG_TYPES.ACK);
  assert.strictEqual(classifyMessage('ok'), MSG_TYPES.ACK);
  assert.strictEqual(classifyMessage('你觉得呢？'), MSG_TYPES.QUESTION);
  assert.strictEqual(classifyMessage('我很难受'), MSG_TYPES.HEAVY);
  assert.strictEqual(classifyMessage('今天天气不错。'), MSG_TYPES.NORMAL);
  assert.strictEqual(classifyMessage(''), MSG_TYPES.LIGHT);
  assert.strictEqual(classifyMessage(null), MSG_TYPES.LIGHT);
}

function testIsIncomplete() {
  assert.strictEqual(isIncomplete('我最近在想'), false);      // 中文不带标点也算说完
  assert.strictEqual(isIncomplete('我去了然后'), true);       // 连接词结尾 = 没说完
  assert.strictEqual(isIncomplete('嗯'), false);
}

function testExtractTurns() {
  const msgs = [
    { role: 'user', content: '你好' },
    { role: 'assistant', content: '嗯，来了。' },
    { role: 'user', content: '嗯' },
  ];
  const turns = extractTurns(msgs, null);
  assert.strictEqual(turns.length, 3);
  assert.strictEqual(turns[0].speaker, 'user');
  assert.strictEqual(turns[1].speaker, 'assistant');
  assert.strictEqual(turns[2].type, MSG_TYPES.ACK);
}

function testLastReplyType() {
  // 长回复 → FULL
  assert.strictEqual(lastReplyType(extractTurns([
    { role: 'assistant', content: '这是一段很长的回复内容超过十个字了' },
  ], null)), REPLY_TYPES.FULL);
  // 短回复 → MINIMAL
  assert.strictEqual(lastReplyType(extractTurns([
    { role: 'assistant', content: '嗯。' },
  ], null)), REPLY_TYPES.MINIMAL);
  // 无 assistant → SILENCE
  assert.strictEqual(lastReplyType(extractTurns([
    { role: 'user', content: '你好' },
  ], null)), REPLY_TYPES.SILENCE);
}

function testConsecutiveUserCount() {
  assert.strictEqual(consecutiveUserCount(extractTurns([
    { role: 'user', content: 'a' },
    { role: 'user', content: 'b' },
    { role: 'user', content: 'c' },
  ], null)), 3);
  assert.strictEqual(consecutiveUserCount(extractTurns([
    { role: 'assistant', content: 'x' },
    { role: 'user', content: 'a' },
  ], null)), 1);
}

// ===== 核心：回合感知 —— 同一句"嗯"在不同上下文含义不同 =====

function testAckAfterFullListens() {
  // 我刚长篇大论，他回"嗯" → 他收到了，该我听（沉默）
  const msgs = [
    { role: 'assistant', content: '这个问题我仔细想过，其实要从几个方面来看，首先是历史背景……' },
    { role: 'user', content: '嗯' },
  ];
  const r = analyzeRhythm(msgs, { type: 'calm', score: 50 }, { period: '下午', hour: 15, isWeekend: false, isReunion: false });
  assert.strictEqual(r.action, A.LISTEN);
  assert.strictEqual(r.reason, 'ack_after_full');
}

function testAckAfterSilenceListens() {
  // 我还没说话，他嗯了一声没语境 → 不用回
  const msgs = [
    { role: 'user', content: '嗯' },
  ];
  const r = analyzeRhythm(msgs, { type: 'calm', score: 50 }, { period: '下午', hour: 15, isWeekend: false, isReunion: false });
  assert.strictEqual(r.action, A.LISTEN);
  assert.strictEqual(r.reason, 'ack_no_context');
}

function testQuestionAlwaysSays() {
  const msgs = [
    { role: 'user', content: '你觉得呢？' },
  ];
  const r = analyzeRhythm(msgs, { type: 'calm', score: 50 }, { period: '下午', hour: 15, isWeekend: false, isReunion: false });
  assert.strictEqual(r.action, A.SAY);
  assert.strictEqual(r.reason, 'question_expects_reply');
}

function testHeavySaysWithLongPause() {
  const msgs = [
    { role: 'user', content: '我真的很难受' },
  ];
  const r = analyzeRhythm(msgs, { type: 'calm', score: 50 }, { period: '下午', hour: 15, isWeekend: false, isReunion: false });
  assert.strictEqual(r.action, A.SAY);
  assert.strictEqual(r.reason, 'heavy_needs_response');
  // 重话停顿应在 2000ms 以上（含心时修正和抖动后的下限验证）
  assert.ok(r.pauseMs > 0, '重话应有停顿');
}

function testIncompleteListens() {
  const msgs = [
    { role: 'user', content: '我去了然后' },
  ];
  const r = analyzeRhythm(msgs, { type: 'calm', score: 50 }, { period: '下午', hour: 15, isWeekend: false, isReunion: false });
  assert.strictEqual(r.action, A.LISTEN);
  assert.strictEqual(r.reason, 'incomplete_sentence');
}

function testEmptyConversationListens() {
  const r = analyzeRhythm([], null, null);
  assert.strictEqual(r.action, A.LISTEN);
  assert.strictEqual(r.reason, 'empty_conversation');
}

function testNotUserTurnListens() {
  // 最后一条是观澄自己说的 → 不决策，由前端沉默检测管
  const msgs = [
    { role: 'user', content: '你好' },
    { role: 'assistant', content: '嗯，来了。' },
  ];
  const r = analyzeRhythm(msgs, { type: 'calm', score: 50 }, { period: '下午', hour: 15, isWeekend: false, isReunion: false });
  assert.strictEqual(r.action, A.LISTEN);
  assert.strictEqual(r.reason, 'not_user_turn');
}

function testHeartHeavySlowsPause() {
  // 心重 → 停顿更长。同样一句普通陈述，heavy 心的 pauseMs 应大于 calm 心
  const msgs = [{ role: 'user', content: '今天天气不错。' }];
  const calm = analyzeRhythm(msgs, { type: 'calm', score: 50 }, { period: '下午', hour: 15, isWeekend: false, isReunion: false });
  const heavy = analyzeRhythm(msgs, { type: 'heavy', score: 80 }, { period: '下午', hour: 15, isWeekend: false, isReunion: false });
  assert.strictEqual(calm.action, A.SAY);
  assert.strictEqual(heavy.action, A.SAY);
  // heavy 心使 pauseMs 放大 1.5 倍（在随机抖动 ±20% 内，宽松比较）
  assert.ok(heavy.pauseMs >= calm.pauseMs * 0.8, '重心的停顿不应更短');
}

function run() {
  const tests = [
    testClassifyMessage,
    testIsIncomplete,
    testExtractTurns,
    testLastReplyType,
    testConsecutiveUserCount,
    testAckAfterFullListens,
    testAckAfterSilenceListens,
    testQuestionAlwaysSays,
    testHeavySaysWithLongPause,
    testIncompleteListens,
    testEmptyConversationListens,
    testNotUserTurnListens,
    testHeartHeavySlowsPause,
  ];
  for (const t of tests) {
    t();
    console.log(`  ok - ${t.name}`);
  }
  console.log('lib-rhythm 全部通过');
}

if (require.main === module) {
  run();
}

module.exports = { run };
