/**
 * public/js/senses/eye.js — 眼：摄像头视觉的「决策」部分（纯逻辑，UMD-lite）
 *
 * 参照 Ackem「编排器决定、系统执行」：这里只回答「这一帧看见了什么」，
 * 不做任何副作用。浏览器 adapter（call-state.js 的 checkMotion）负责 getUserMedia +
 * 截帧，把帧数据喂进来，再把返回的事件翻译成 updateOnlineStatus / 问候等动作。
 *
 * UMD-lite：浏览器 <script> 加载后挂 window.GuanchengEye，Node 单测直接 require。
 *
 * 用法：
 *   const { createEye, EVENTS } = GuanchengEye;                    // 浏览器
 *   const { createEye, EVENTS } = require('./public/js/senses/eye.js'); // Node
 *   const eye = createEye({ motionThreshold: 5000 });
 *   const { event, present } = eye.observe(frameData); // frameData: Uint8ClampedArray (RGBA)
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.GuanchengEye = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ===== 事件 =====
  const EVENTS = Object.freeze({
    APPEARED: 'APPEARED',       // 之前没人，现在检测到运动 → 有人出现
    LEFT: 'LEFT',               // 之前有人，现在无运动 → 可能离开
    MOVING: 'MOVING',           // 持续有人在动
    STILL_PRESENT: 'STILL_PRESENT', // 无运动但帧有内容（静坐）
    NO_CHANGE: 'NO_CHANGE',     // 无事件
  });

  /**
   * 检测一帧是否有内容（非黑屏/非空白）。
   * 采样检测：每 sampleStep 字节取一个像素，亮度超过 threshold 的采样点占比 > ratio 即认为有内容。
   */
  function frameHasContent(frameData, opts = {}) {
    const { contentThreshold = 25, contentRatio = 0.08 } = opts;
    if (!frameData || !frameData.length) return false;
    let brightPixels = 0;
    for (let i = 0; i < frameData.length; i += 256) {
      const r = frameData[i], g = frameData[i + 1], b = frameData[i + 2];
      const brightness = (r + g + b) / 3;
      if (brightness > contentThreshold) brightPixels++;
    }
    const totalSamples = Math.floor(frameData.length / 256);
    return brightPixels > totalSamples * contentRatio;
  }

  /**
   * 帧差：两帧 R 通道的采样差异和。
   */
  function frameDiff(prevFrame, currFrame) {
    if (!prevFrame || !currFrame) return 0;
    const len = Math.min(prevFrame.length, currFrame.length);
    let diff = 0;
    for (let i = 0; i < len; i += 64) {
      diff += Math.abs(currFrame[i] - prevFrame[i]);
    }
    return diff;
  }

  /**
   * 创建一只眼睛：维护「上一帧」和「是否有人在画面里」两个内部状态，
   * 每喂一帧返回一个事件，供上层决策是否问候/上线/离线。
   */
  function createEye(opts = {}) {
    const { motionThreshold = 5000, contentThreshold = 25, contentRatio = 0.08 } = opts;

    let lastFrame = null;     // 上一帧 RGBA
    let present = false;      // 是否有人

    function observe(frameData) {
      if (!frameData || !frameData.length) {
        return { event: EVENTS.NO_CHANGE, present };
      }

      if (!lastFrame) {
        // 第一帧：只记录，不判定（需要两帧才能算差异）
        lastFrame = frameData;
        return { event: EVENTS.NO_CHANGE, present };
      }

      const diff = frameDiff(lastFrame, frameData);
      const hasMotion = diff > motionThreshold;
      const hasContent = frameHasContent(frameData, { contentThreshold, contentRatio });

      lastFrame = frameData;

      let event;
      if (hasMotion && !present) {
        present = true;
        event = EVENTS.APPEARED;
      } else if (!hasMotion && present) {
        present = false;
        event = EVENTS.LEFT;
      } else if (hasMotion && present) {
        event = EVENTS.MOVING;
      } else if (!hasMotion && !present && hasContent) {
        present = true;
        event = EVENTS.STILL_PRESENT;
      } else {
        event = EVENTS.NO_CHANGE;
      }

      return { event, present };
    }

    return {
      observe,
      get present() { return present; },
      reset() { lastFrame = null; present = false; },
    };
  }

  return { EVENTS, frameHasContent, frameDiff, createEye };
}));
