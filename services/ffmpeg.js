/**
 * services/ffmpeg.js — ffmpeg 可执行文件路径解析
 *
 * 职责：在 Windows 下找到 ffmpeg 的绝对路径，避免 spawn 找不到。
 * 只算一次，缓存结果。
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

let cached = null;

function resolve() {
  if (cached) return cached;

  // 优先用 where 找
  try {
    const where = execSync('where ffmpeg', { encoding: 'utf8' }).split('\n')[0].trim();
    if (where && fs.existsSync(where)) {
      cached = where;
      return cached;
    }
  } catch (e) { /* 找不到就用兜底 */ }

  // 兜底：WinGet Links + 常见安装路径
  const candidates = [
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'),
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) { cached = c; return cached; }
  }

  cached = 'ffmpeg'; // 最后 fallback 到 PATH
  return cached;
}

module.exports = { resolve };
