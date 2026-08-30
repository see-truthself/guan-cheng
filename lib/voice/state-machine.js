/**
 * lib/voice/state-machine.js — 通话状态机（re-export 兼容层）
 *
 * 真实实现已迁移到 public/js/voice/state-machine.js（UMD-lite），
 * 因为通话状态机必须能在浏览器端跑（浏览器无法 require lib/）。
 * 本文件保留为 Node 侧的旧路径转发，避免破坏现有 require 点。
 *
 * 新代码请直接用 public/js/voice/state-machine.js。
 */
module.exports = require('../../public/js/voice/state-machine.js');
