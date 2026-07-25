/**
 * scripts/generate-sprites.js
 *
 * 纯代码生成观澄精灵 PNG（不需要源图）
 * 8色调色板 + 像素风 + 气泡壳
 */

import { PNG } from 'pngjs';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT = path.join(__dirname, '..', 'assets');
const STATES = path.join(OUTPUT, 'states');

// 8色调色板（来自设计规范）
const PAL = {
  transparent: [0, 0, 0, 0],
  highlight:   [212, 208, 200],  // #D4D0C8
  bodyLight:   [184, 180, 168],  // #B8B4A8
  body:        [143, 168, 155],  // #8FA89B
  bodyDark:    [91, 138, 114],   // #5B8A72
  bubble:      [107, 143, 122],  // #6B8F7A
  accent:      [199, 91, 58],    // #C75B3A
  outline:     [58, 53, 48],     // #3A3530
};

/**
 * 创建空像素画布
 */
function createCanvas(w, h) {
  const canvas = [];
  for (let y = 0; y < h; y++) {
    canvas[y] = [];
    for (let x = 0; x < w; x++) {
      canvas[y][x] = PAL.transparent;
    }
  }
  return canvas;
}

/**
 * 绘制矩形
 */
function rect(canvas, x, y, w, h, color) {
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      const py = y + dy, px = x + dx;
      if (py >= 0 && py < canvas.length && px >= 0 && px < canvas[0].length) {
        canvas[py][px] = color;
      }
    }
  }
}

/**
 * 绘制圆角矩形（简化版）
 */
function roundRect(canvas, x, y, w, h, r, color) {
  // 主体
  rect(canvas, x + r, y, w - r * 2, h, color);
  rect(canvas, x, y + r, w, h - r * 2, color);
  // 四角（简化：小方块代替圆角）
  rect(canvas, x, y, r, r, color);
  rect(canvas, x + w - r, y, r, r, color);
  rect(canvas, x, y + h - r, r, r, color);
  rect(canvas, x + w - r, y + h - r, r, r, color);
}

/**
 * 绘制眼睛（不同状态）
 */
function drawEyes(canvas, state, cx, cy) {
  const eyeColor = PAL.outline;
  const pupilColor = PAL.transparent;

  switch (state) {
    case 'idle':
      // 闭眼：两条横线
      rect(canvas, cx - 4, cy - 1, 3, 1, eyeColor);
      rect(canvas, cx + 2, cy - 1, 3, 1, eyeColor);
      break;
    case 'thinking':
      // 圆点眼
      rect(canvas, cx - 4, cy - 1, 2, 2, eyeColor);
      rect(canvas, cx + 2, cy - 1, 2, 2, eyeColor);
      break;
    case 'speaking':
      // 笑眼（弯线）
      // 上弧
      rect(canvas, cx - 4, cy - 1, 1, 1, eyeColor);
      rect(canvas, cx - 2, cy - 2, 1, 1, eyeColor);
      rect(canvas, cx, cy - 2, 1, 1, eyeColor);
      rect(canvas, cx + 2, cy - 1, 1, 1, eyeColor);
      // 下弧
      rect(canvas, cx - 2, cy, 1, 1, eyeColor);
      rect(canvas, cx, cy, 1, 1, eyeColor);
      break;
    case 'tool':
      // 星眼
      const star = [
        [0,0,0,1,1,0,0,0],
        [0,0,1,1,1,1,0,0],
        [1,1,1,1,1,1,1,1],
        [0,1,1,1,1,1,1,0],
        [0,0,1,1,1,1,0,0],
        [0,1,1,0,0,1,1,0],
      ];
      for (let sy = 0; sy < star.length; sy++) {
        for (let sx = 0; sx < star[sy].length; sx++) {
          if (star[sy][sx]) rect(canvas, cx - 4 + sx, cy - 2 + sy, 1, 1, eyeColor);
        }
      }
      break;
    case 'success':
      // 开心眼（^ ^）
      rect(canvas, cx - 4, cy, 1, 1, eyeColor);
      rect(canvas, cx - 2, cy - 1, 1, 1, eyeColor);
      rect(canvas, cx, cy - 1, 1, 1, eyeColor);
      rect(canvas, cx + 2, cy, 1, 1, eyeColor);
      break;
    case 'error':
      // X X
      const xs = [[0,0,1,0,0],[0,1,0,1,0],[1,0,0,0,1],[0,1,0,1,0],[0,0,1,0,0]];
      for (let sy = 0; sy < 5; sy++) {
        for (let sx = 0; sx < 5; sx++) {
          if (xs[sy][sx]) rect(canvas, cx - 4 + sx, cy - 2 + sy, 1, 1, eyeColor);
        }
      }
      break;
  }
}

/**
 * 绘制精灵身体
 */
function drawBody(canvas, state) {
  const w = canvas[0].length;
  const h = canvas.length;
  const cx = Math.floor(w / 2);
  const cy = Math.floor(h / 2);

  // 气泡壳（外层）
  const bubbleColor = PAL.bubble;
  // 大圆角矩形作为气泡
  roundRect(canvas, 4, 4, w - 8, h - 8, 6, bubbleColor);

  // 气泡上的光点
  rect(canvas, 6, 6, 2, 2, PAL.highlight);
  rect(canvas, w - 8, 6, 2, 2, PAL.highlight);
  rect(canvas, 6, h - 8, 2, 2, PAL.highlight);
  rect(canvas, w - 8, h - 8, 2, 2, PAL.highlight);

  // 精灵本体（内层圆）
  const bodyColor = PAL.body;
  roundRect(canvas, cx - 8, cy - 8, 16, 16, 4, bodyColor);

  // 额间旋涡
  rect(canvas, cx - 1, cy - 4, 2, 2, PAL.bodyDark);
  rect(canvas, cx - 2, cy - 3, 4, 1, PAL.bodyDark);

  // 小嘴
  rect(canvas, cx - 1, cy + 2, 2, 1, PAL.bodyDark);

  // 小手（两侧）
  rect(canvas, cx - 11, cy + 1, 3, 2, bodyColor);
  rect(canvas, cx + 8, cy + 1, 3, 2, bodyColor);

  // 小脚
  rect(canvas, cx - 5, cy + 7, 2, 2, bodyColor);
  rect(canvas, cx + 3, cy + 7, 2, 2, bodyColor);

  // 眼睛
  drawEyes(canvas, state, cx, cy - 2);
}

/**
 * 像素画 → PNG Buffer
 */
function toPNG(canvas) {
  const h = canvas.length;
  const w = canvas[0].length;
  const png = new PNG({ width: w, height: h });

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (png.width * y + x) * 4;
      const [r, g, b, a] = canvas[y][x];
      png.data[idx] = r;
      png.data[idx + 1] = g;
      png.data[idx + 2] = b;
      png.data[idx + 3] = a;
    }
  }

  return PNG.sync.write(png);
}

/**
 * 生成单个精灵
 */
function generateSprite(state, size = 64) {
  const canvas = createCanvas(size, size);
  drawBody(canvas, state);
  return toPNG(canvas);
}

// ── 主程序 ──
async function main() {
  fs.mkdirSync(OUTPUT, { recursive: true });
  fs.mkdirSync(STATES, { recursive: true });

  const states = ['idle', 'thinking', 'tool', 'success', 'error'];

  // 生成默认精灵
  const sprite = generateSprite('idle');
  fs.writeFileSync(path.join(OUTPUT, 'sprite.png'), sprite);
  console.log('✅ sprite.png (idle, 64x64)');

  // 生成状态精灵
  for (const state of states) {
    const png = generateSprite(state);
    fs.writeFileSync(path.join(STATES, `${state}.png`), png);
    console.log(`✅ states/${state}.png (64x64)`);
  }

  console.log('\n全部精灵已生成！');
}

main().catch(e => {
  console.error('失败:', e.message);
  process.exit(1);
});
