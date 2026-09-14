/**
 * lib/life-loop.js — Loop B · 生命循环（V7.1）
 *
 * 观澄第一次拥有不依赖用户说话的自主节律。
 *
 * 时钟表（三 Loop 规划定稿）：
 *   心跳 1min  —— heart.decay()（心绪回落） + attention.decay()（焦点走神）
 *   巡检 30min —— 预留（V7.3 接 dream 挂钟 + Reflection；先打日志占位）
 *
 * 铁律：
 *   - B 零 LLM（dream 每日 1 次除外，V7.3）
 *   - 心跳回调永不抛异常——任何一处坏了，记日志继续跳，绝不拖死服务
 *   - start()/stop() 幂等，可测试
 */
const { getSharedHeart } = require('./heart.js');
const attention = require('./attention.js');

const HEARTBEAT_MS = 60 * 1000;        // 心跳 1min
const PATROL_MS = 30 * 60 * 1000;      // 巡检 30min

let heartbeatTimer = null;
let patrolTimer = null;
let running = false;
let beats = 0;

function safeStep(name, fn) {
  try {
    fn();
  } catch (e) {
    console.error(`[life-loop] ${name} 异常（心跳继续）:`, e.message);
  }
}

function heartbeat() {
  beats += 1;
  const heart = getSharedHeart(); // 与 A 共享的同一颗心
  safeStep('heart.decay', () => heart.decay());
  safeStep('attention.decay', () => attention.decay());
}

function patrol() {
  // V7.3 接线点：dreamIfDue + Reflection 巡看失败任务。先占位可观测。
  safeStep('patrol', () => {
    console.log('[life-loop] 30min 巡检（V7.3 接 dream/Reflection）');
  });
}

/** 启动 Loop B。幂等：重复调用不重复起跳。 */
function start() {
  if (running) return { started: false, beats };
  running = true;
  heartbeatTimer = setInterval(heartbeat, HEARTBEAT_MS);
  patrolTimer = setInterval(patrol, PATROL_MS);
  console.log(`[life-loop] Loop B 心跳启动（${HEARTBEAT_MS / 1000}s 心跳 · ${PATROL_MS / 60000}min 巡检）`);
  return { started: true, beats };
}

function stop() {
  if (!running) return { stopped: false, beats };
  running = false;
  if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  if (patrolTimer) { clearInterval(patrolTimer); patrolTimer = null; }
  console.log(`[life-loop] Loop B 停跳（共 ${beats} 拍）`);
  return { stopped: true, beats };
}

function status() { return { running, beats }; }

module.exports = { start, stop, status, heartbeat, patrol };
