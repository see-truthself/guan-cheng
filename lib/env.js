/**
 * lib/env.js — 统一 dotenv 加载（所有入口最先 require 这里）
 *
 * 用绝对路径（基于本文件位置），不依赖进程 cwd。
 * 模块缓存保证幂等：server.js 先加载后，lib/llm.js 等重复 require 无副作用。
 */
const path = require('path');

require('dotenv').config({
  path: [
    path.resolve(__dirname, '..', '.env.local'),
    path.resolve(__dirname, '..', '.env'),
  ],
});
