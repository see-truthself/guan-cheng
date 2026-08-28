/**
 * public/js/voice/bus.js — 观澄器官间通信总线
 *
 * 四个板块（状态机/耳/嘴/眼）之间不互相 import，
 * 通过这个极简事件总线通信。
 *
 * 事件清单：
 *   state:change    — 状态切换 {from, to}
 *   user:speak      — 用户开口说话 {text}
 *   ai:reply        — AI 回复文本 {text, sentences}
 *   tts:done        — TTS 播放完毕
 *   camera:event    — 摄像头检测事件 {event, present}
 *   recording:timeout — 录音超时
 */
const bus = {
  _handlers: {},

  on(event, fn) {
    (this._handlers[event] ||= []).push(fn);
  },

  off(event, fn) {
    const a = this._handlers[event];
    if (a) {
      const i = a.indexOf(fn);
      if (i !== -1) a.splice(i, 1);
    }
  },

  emit(event, data) {
    const handlers = this._handlers[event];
    if (handlers) {
      for (const fn of handlers) {
        try { fn(data); } catch (e) { console.error(`[bus] ${event} handler error:`, e); }
      }
    }
  },
};

window.GCBus = bus;
