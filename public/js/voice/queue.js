/**
 * public/js/voice/queue.js — TTS 队列（纯状态，UMD-lite）
 *
 * 只管理"待播句子、是否正在播、下一个播谁"的状态与判定，
 * 不碰 Audio/fetch/DOM。浏览器播放副作用由 call/mouth.js 实现。
 *
 * UMD-lite：浏览器 <script> 挂 window.GuanchengVoiceQueue，Node 单测直接 require。
 *
 * 用法：
 *   const { createQueue } = GuanchengVoiceQueue;                       // 浏览器
 *   const { createQueue } = require('./public/js/voice/queue.js');     // Node
 *   const q = createQueue();
 *   q.push('句子1');
 *   if (q.shouldContinue) { const text = q.start(); /* 播放 *\/ q.finish(); }
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.GuanchengVoiceQueue = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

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

      /** 队尾一句（去重用，不弹出）；队列空返回 null */
      peekLast() { return items.length ? items[items.length - 1] : null; },

      /** 开始播当前句：弹出队首并标记"正在播"。队列空返回 null（不改变 playing） */
      start() {
        if (items.length === 0) return null;
        playing = true;
        return items.shift();
      },

      /** 当前句播放结束（成功/失败/打断后复位） */
      finish() { playing = false; },

      /** 判定：空闲且有货 → 应该继续播 */
      get shouldContinue() { return !playing && items.length > 0; },

      /** 判定：全部播完 */
      get isDone() { return !playing && items.length === 0; },
    };
  }

  return { createQueue };
}));
