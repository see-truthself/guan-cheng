/**
 * scripts/test-voice-state-machine.js — 语音状态机单测
 *
 * 覆盖：正常通话流程 / 打断 / 挂断 / 双按 startCall / 空 ASR / ASR 失败 /
 * TTS 失败 / 沉默超时 / 非法事件 / 非法初始状态 / effects 不可污染 / inCall+reset
 *
 * 独立运行：node scripts/test-voice-state-machine.js
 * 也作为 smoke 的一项（testVoiceStateMachine）被 scripts/smoke-test.js 调用。
 */
const assert = require('assert');
const path = require('path');
const { STATES, EVENTS, EFFECTS, createMachine } = require(path.join(__dirname, '..', 'lib', 'voice', 'state-machine.js'));

const ev = type => ({ type });

function testNormalCallFlow() {
  const m = createMachine();
  let r;

  // 启动 → 问候
  r = m.next(ev(EVENTS.CALL_STARTED));
  assert.strictEqual(r.state, STATES.PROCESSING);
  assert.deepStrictEqual(r.effects, [EFFECTS.UNLOCK_AUDIO, EFFECTS.DECAY_MOOD, EFFECTS.FETCH_GREETING]);

  // 问候语就绪 → 播放
  r = m.next(ev(EVENTS.TTS_QUEUED));
  assert.strictEqual(r.state, STATES.SPEAKING);
  assert.deepStrictEqual(r.effects, [EFFECTS.PLAY_TTS]);

  // 播完 → 听
  r = m.next(ev(EVENTS.TTS_FINISHED));
  assert.strictEqual(r.state, STATES.LISTENING);

  // 录音结束 → 识别
  r = m.next(ev(EVENTS.RECORDING_FINISHED));
  assert.strictEqual(r.state, STATES.PROCESSING);
  assert.deepStrictEqual(r.effects, [EFFECTS.STOP_RECORDING, EFFECTS.SEND_ASR]);

  // 识别成功 → 发 LLM
  r = m.next(ev(EVENTS.ASR_SUCCEEDED));
  assert.strictEqual(r.state, STATES.PROCESSING);
  assert.deepStrictEqual(r.effects, [EFFECTS.SEND_CHAT]);

  // LLM 首 token → 开始播
  r = m.next(ev(EVENTS.LLM_FIRST_TOKEN));
  assert.strictEqual(r.state, STATES.SPEAKING);

  // 流结束（剩余文本进 TTS）→ 仍在播
  r = m.next(ev(EVENTS.LLM_STREAM_FINISHED));
  assert.strictEqual(r.state, STATES.SPEAKING);
  assert.deepStrictEqual(r.effects, [EFFECTS.PLAY_TTS]);

  // 播完 → 听；挂断 → IDLE
  m.next(ev(EVENTS.TTS_FINISHED));
  assert.strictEqual(m.state, STATES.LISTENING);
  r = m.next(ev(EVENTS.CALL_ENDED));
  assert.strictEqual(r.state, STATES.IDLE);
  assert.deepStrictEqual(r.effects, [EFFECTS.STOP_ALL]);
}

function testBargeIn() {
  const m = createMachine();
  m.next(ev(EVENTS.CALL_STARTED));
  m.next(ev(EVENTS.TTS_QUEUED)); // SPEAKING
  const r = m.next(ev(EVENTS.BARGE_IN));
  assert.strictEqual(r.state, STATES.LISTENING);
  assert.deepStrictEqual(r.effects, [EFFECTS.STOP_TTS, EFFECTS.START_RECORDING]);
}

function testHangupFromEveryActiveState() {
  // SPEAKING
  let m = createMachine();
  m.next(ev(EVENTS.CALL_STARTED));
  m.next(ev(EVENTS.TTS_QUEUED));
  assert.strictEqual(m.next(ev(EVENTS.CALL_ENDED)).state, STATES.IDLE);
  assert.deepStrictEqual(m.next(ev(EVENTS.CALL_ENDED)).effects, [EFFECTS.IGNORE]);

  // PROCESSING
  m = createMachine();
  m.next(ev(EVENTS.CALL_STARTED));
  assert.strictEqual(m.next(ev(EVENTS.CALL_ENDED)).state, STATES.IDLE);

  // LISTENING
  m = createMachine();
  m.next(ev(EVENTS.CALL_STARTED));
  m.next(ev(EVENTS.TTS_QUEUED));
  m.next(ev(EVENTS.TTS_FINISHED));
  assert.strictEqual(m.state, STATES.LISTENING);
  assert.strictEqual(m.next(ev(EVENTS.CALL_ENDED)).state, STATES.IDLE);
}

function testDoubleStartIgnored() {
  const m = createMachine();
  m.next(ev(EVENTS.CALL_STARTED)); // → PROCESSING
  const r = m.next(ev(EVENTS.CALL_STARTED)); // 已在通话中 → 拒绝
  assert.strictEqual(r.state, STATES.PROCESSING);
  assert.deepStrictEqual(r.effects, [EFFECTS.IGNORE]);
}

function testEmptyAsrReturnsToListening() {
  const m = createMachine();
  m.next(ev(EVENTS.CALL_STARTED));
  m.next(ev(EVENTS.TTS_QUEUED));
  m.next(ev(EVENTS.TTS_FINISHED)); // LISTENING
  m.next(ev(EVENTS.RECORDING_FINISHED)); // PROCESSING
  const r = m.next(ev(EVENTS.ASR_EMPTY));
  assert.strictEqual(r.state, STATES.LISTENING);
  assert.deepStrictEqual(r.effects, [EFFECTS.START_RECORDING]);
}

function testAsrFailedReturnsToListening() {
  const m = createMachine();
  m.next(ev(EVENTS.CALL_STARTED));
  m.next(ev(EVENTS.TTS_QUEUED));
  m.next(ev(EVENTS.TTS_FINISHED));
  m.next(ev(EVENTS.RECORDING_FINISHED));
  const r = m.next(ev(EVENTS.ASR_FAILED));
  assert.strictEqual(r.state, STATES.LISTENING);
  assert.deepStrictEqual(r.effects, [EFFECTS.START_RECORDING]);
}

function testTtsFailedNotStuckInSpeaking() {
  const m = createMachine();
  m.next(ev(EVENTS.CALL_STARTED));
  m.next(ev(EVENTS.TTS_QUEUED)); // SPEAKING
  const r = m.next(ev(EVENTS.TTS_FAILED));
  assert.strictEqual(r.state, STATES.LISTENING);
  assert.deepStrictEqual(r.effects, [EFFECTS.START_RECORDING]);
}

function testSilenceTimeoutTriggersProactive() {
  const m = createMachine();
  m.next(ev(EVENTS.CALL_STARTED));
  m.next(ev(EVENTS.TTS_QUEUED));
  m.next(ev(EVENTS.TTS_FINISHED)); // LISTENING
  const r = m.next(ev(EVENTS.SILENCE_TIMEOUT));
  assert.strictEqual(r.state, STATES.PROCESSING);
  assert.deepStrictEqual(r.effects, [EFFECTS.SEND_PROACTIVE]);
}

function testIllegalEventIgnored() {
  const m = createMachine(); // IDLE
  assert.strictEqual(m.next(ev(EVENTS.ASR_SUCCEEDED)).state, STATES.IDLE);
  assert.deepStrictEqual(m.next(ev(EVENTS.ASR_SUCCEEDED)).effects, [EFFECTS.IGNORE]);

  // LISTENING 下收到 LLM_FIRST_TOKEN（非法：还没识别）
  m.next(ev(EVENTS.CALL_STARTED));
  m.next(ev(EVENTS.TTS_QUEUED));
  m.next(ev(EVENTS.TTS_FINISHED)); // LISTENING
  const r = m.next(ev(EVENTS.LLM_FIRST_TOKEN));
  assert.strictEqual(r.state, STATES.LISTENING);
  assert.deepStrictEqual(r.effects, [EFFECTS.IGNORE]);
}

function testInvalidInitialStateThrows() {
  assert.throws(() => createMachine('FOO'), /Invalid initial state/);
}

function testEffectsAreFreshCopies() {
  const m = createMachine();
  m.next(ev(EVENTS.CALL_STARTED));
  m.next(ev(EVENTS.TTS_QUEUED));
  const r1 = m.next(ev(EVENTS.BARGE_IN));
  r1.effects.push('HACK'); // 污染返回的数组不应影响转移表

  const m2 = createMachine();
  m2.next(ev(EVENTS.CALL_STARTED));
  m2.next(ev(EVENTS.TTS_QUEUED));
  const r2 = m2.next(ev(EVENTS.BARGE_IN));
  assert.deepStrictEqual(r2.effects, [EFFECTS.STOP_TTS, EFFECTS.START_RECORDING]);
}

function testInCallAndReset() {
  const m = createMachine();
  assert.strictEqual(m.inCall, false);
  m.next(ev(EVENTS.CALL_STARTED));
  assert.strictEqual(m.inCall, true);
  m.reset();
  assert.strictEqual(m.state, STATES.IDLE);
  assert.strictEqual(m.inCall, false);
}

const tests = [
  testNormalCallFlow,
  testBargeIn,
  testHangupFromEveryActiveState,
  testDoubleStartIgnored,
  testEmptyAsrReturnsToListening,
  testAsrFailedReturnsToListening,
  testTtsFailedNotStuckInSpeaking,
  testSilenceTimeoutTriggersProactive,
  testIllegalEventIgnored,
  testInvalidInitialStateThrows,
  testEffectsAreFreshCopies,
  testInCallAndReset,
];

function run() {
  for (const test of tests) {
    test();
    console.log(`  ok - ${test.name}`);
  }
}

if (require.main === module) {
  try {
    run();
    console.log('voice-state-machine 全部通过');
  } catch (e) {
    console.error(e);
    process.exit(1);
  }
}

module.exports = { run, tests };
