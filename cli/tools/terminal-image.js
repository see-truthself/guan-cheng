/**
 * tools/terminal-image.js — 终端图片显示（观澄设计规范 v1）
 *
 * 状态精灵路径：
 *   assets/states/idle.png      — 待机
 *   assets/states/thinking.png  — 思考
 *   assets/states/tool.png      — 调用工具
 *   assets/states/success.png   — 完成
 *   assets/states/error.png     — 错误
 *
 * 不支持图片的终端 → 自动降级到 Unicode/ASCII
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(__dirname, '..', 'assets');
const STATES_DIR = path.join(ASSETS, 'states');

const ESC = '\x1b';

// ── 终端检测 ──
function supportsImage() {
  const term = process.env.TERM || '';
  const termProg = process.env.TERM_PROGRAM || '';
  if (term.includes('kitty') || term.includes('ghostty') || term.includes('wezterm')) return true;
  if (termProg === 'iTerm.app') return true;
  if (process.env.WT_SESSION) return true;
  if (termProg === 'vscode') return true;
  return false;
}

// ── Kitty graphics protocol ──
function kittySend(pngBase64, width, height) {
  let seq = `${ESC}_Gf=100;`;
  if (width) seq += `w=${width};`;
  if (height) seq += `h=${height};`;
  seq += `a=${pngBase64};t=d;m=0${ESC}\\`;
  process.stdout.write(seq + '\n');
}

// ── 显示状态精灵 ──
export function showStateSprite(state) {
  const filepath = path.join(STATES_DIR, `${state}.png`);
  if (!fs.existsSync(filepath)) return false;

  try {
    const pngData = fs.readFileSync(filepath);
    kittySend(pngData.toString('base64'), 12, 12);
    return true;
  } catch (e) {
    return false;
  }
}

// ── 显示默认精灵 ──
export function showSprite() {
  const filepath = path.join(ASSETS, 'sprite.png');
  if (!fs.existsSync(filepath)) return false;

  try {
    const pngData = fs.readFileSync(filepath);
    kittySend(pngData.toString('base64'), 12, 12);
    return true;
  } catch (e) {
    return false;
  }
}

// ── 检查是否有任何精灵图片 ──
export function hasAnySprite() {
  return fs.existsSync(path.join(ASSETS, 'sprite.png')) ||
    fs.existsSync(path.join(STATES_DIR, 'idle.png'));
}
