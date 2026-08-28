/**
 * lib/senses/eye.js — 眼（re-export 兼容层）
 *
 * 眼的纯逻辑已迁移到 public/js/senses/eye.js（UMD-lite），
 * 因为浏览器无法 require lib/，而摄像头视觉必须在浏览器端跑。
 * 本文件保留为 Node 侧的旧路径转发，避免破坏现有 require 点。
 *
 * 新代码请直接用 public/js/senses/eye.js。
 */
module.exports = require('../../public/js/senses/eye.js');
