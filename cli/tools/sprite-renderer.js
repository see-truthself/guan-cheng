/**
 * tools/sprite-renderer.js — 观澄终端精灵渲染器
 *
 * 三层渲染：
 *   L1: PNG 图片（Kitty 协议）
 *   L2: Unicode 澄泡形象（圆脑袋 + 闭眼 + 坐禅）
 *   L3: ASCII 简约版
 *
 * 形象：观澄是一个住在终端里的小墨团。
 *   圆脑袋（气泡壳），闭眼⌒⌒，小嘴，坐禅姿态。
 */

import chalk from 'chalk';

// ── 调色板 ──
const P = {
  body:    chalk.hex('#8FA89B'),
  bubble:  chalk.hex('#6B8F7A'),
  dark:    chalk.hex('#5B8A72'),
  accent:  chalk.hex('#C75B3A'),
  eye:     chalk.hex('#1A1A1A'),
  dim:     chalk.hex('#5B5B5B'),
};

// ── 眼睛状态 ──
const EYES = {
  idle:      '⌒  ⌒',
  thinking:  '•  •',
  speaking:  '◡  ◡',
  listening:'◎  ◎',
  tool:      '✦  ✦',
  success:   '^  ^',
  error:     '×  ×',
};

// ── 统一 16 字符宽 ──
export const SPRITE_WIDTH = 16;

/**
 * 构建观澄小墨团形象（16 字符宽）
 *
 *       ╭──────╮
 *     ╱  ·    ·  ╲
 *    │  ╭────╮  │
 *    │  │⌒ ⌒│  │
 *    │  │ ◉ │  │
 *    │  │ ─ │  │
 *    │  ╰────╯  │
 *    │    ┃ ┃   │
 *    │   ┃   ┃  │
 *     ╲       ╱
 *      ╰─────╯
 */
export function renderUnicodeSprite(state = 'idle') {
  const eyes = EYES[state] || EYES.idle;
  const b = P.bubble;
  const body = P.body;
  const dark = P.dark;

  return [
    b('      ╭──────╮'),
    b('    ╱  ·    ·  ╲'),
    b('   │  ╭────╮  │'),
    b('   │  │') + P.eye(eyes) + b('│  │'),
    b('   │  │ ') + dark('◉') + b(' │  │'),
    b('   │  │ ') + dark('─') + b('  │  │'),
    b('   │  ╰────╯  │'),
    b('   │   ') + dark('┃ ┃') + b('   │'),
    b('   │  ') + dark('┃   ┃') + b('  │'),
    b('    ╲       ╱'),
    b('     ╰─────╯'),
  ];
}

// ── 渲染 ASCII 简约版（最低兼容）──
export function renderAsciiSprite(state = 'idle') {
  const eyes = EYES[state] || EYES.idle;
  return [
    '      .----.',
    '    .\'      \'.',
    '   |  .------.  |',
    '   |  |' + eyes + '|  |',
    '   |  |  @  |  |',
    '   |  |  -  |  |',
    '   |  \'------\'  |',
    '   |   | |   |',
    '   |  |   |  |',
    '    \\.       /',
    '      \'-----\'',
  ];
}

// ── 状态表情 / 文字 ──
export function getStatusEmoji(state) {
  const map = {
    idle:      '🌿',
    thinking:  '🌊',
    speaking:  '✍️',
    listening: '👂',
    tool:      '🪨',
    success:   '🍃',
    error:     '🍂',
  };
  return map[state] || '🌿';
}

export function getStatusText(state) {
  const map = {
    idle:      '澄息中……',
    thinking:  '观照中……',
    speaking:  '落笔……',
    listening: '倾听……',
    tool:      '行于外……',
    success:   '已澄。',
    error:     '墨迹散了',
  };
  return map[state] || '澄息中……';
}
