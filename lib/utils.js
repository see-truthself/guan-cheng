/**
 * lib/utils.js — 跨模块共享的小工具函数
 */
'use strict';

/** 本地日期字符串 YYYY-MM-DD（dreaming / memory/obsidian-sync 共用） */
function localDateStr(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

module.exports = { localDateStr };
