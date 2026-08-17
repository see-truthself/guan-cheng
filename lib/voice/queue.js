/**
 * lib/voice/queue.js — TTS 队列（纯状态，零浏览器依赖，可单测）
 *
 * 只管理"待播句子、是否正在播、下一个播谁"的状态与判定，
 * 不碰 Audio/fetch/DOM。浏览器侧播放副作用（调 /api/dashscope-tts、
 * Audio 播放等）由 public/js/voice/mouth.js adapter 实现，
 * 用本模块的判定决定是否继续。
 *
 * 对应 call-state.js 里 ttsQueue / ttsPlaying / playNextTTS 守卫 /
 * waitForTTSComplete 结束条件的纯逻辑部分。
 *
 * 用法：
 *   const { createQueue } = require('./lib/voice/queue.js');
 *   const q = createQueue();
 *   q.push('句子1');
 *   if (q.shouldContinue) { const text = q.start(); /* 播放 *\/ q.finish(); }
 */
function createQueue() {
  const items = [];
  let playing = false;

  return {
    /** 追加一句待播文本（空串/纯空白忽略） */
    push(text) {
      const s = String(text || '').trim();
      if (s) items.push(s);
    },

    /** 清空队列并复位播放状态（打断/挂断用） */
    clear() {
      items.length = 0;
      playing = false;
    },

    get size() { return items.length; },
    get isEmpty() { return items.length === 0; },
    get isPlaying() { return playing; },

    /** 下一句待播文本（不弹出）；队列空返回 null */
    peek() { return items.length ? items[0] : null; },

    /**
     * 开始播当前句：弹出队首并标记"正在播"。
     * @returns {string|null} 待播文本；队列空返回 null（不改变 playing）
     */
    start() {
      if (items.length === 0) return null;
      playing = true;
      return items.shift();
    },

    /** 当前句播放结束（成功/失败/打断后复位） */
    finish() { playing = false; },

    /** 判定：空闲且有货 → 应该继续播（对应 playNextTTS 的守卫） */
    get shouldContinue() { return !playing && items.length > 0; },

    /** 判定：全部播完（对应 waitForTTSComplete 的结束条件） */
    get isDone() { return !playing && items.length === 0; },
  };
}

module.exports = { createQueue };
