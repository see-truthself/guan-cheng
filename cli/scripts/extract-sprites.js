/**
 * scripts/extract-sprites.js
 *
 * 从设计规范图中提取精灵 PNG
 * 用法：node scripts/extract-sprites.js
 *
 * 先确保 assets/source.png 是那张设计规范图
 */

import sharp from 'sharp';
import path from 'path';
import fs from 'fs';

const SOURCE = path.join(__dirname, '..', 'assets', 'source.png');
const OUTPUT_DIR = path.join(__dirname, '..', 'assets');
const STATES_DIR = path.join(OUTPUT_DIR, 'states');

async function main() {
  if (!fs.existsSync(SOURCE)) {
    console.log('请先将设计规范图保存为: ' + SOURCE);
    process.exit(1);
  }

  // 读取源图片信息
  const meta = await sharp(SOURCE).metadata();
  console.log(`源图片: ${meta.width}x${meta.height}`);

  const W = meta.width;
  const H = meta.height;

  // 裁剪配置（基于设计规范图的布局估算）
  // 坐标格式: { x, y, w, h } — 像素值，可根据实际图片调整
  const crops = {
    // 主图标 — 128x128（8色版，用于启动画面）
    'sprite':        { x: Math.floor(W * 0.55), y: Math.floor(H * 0.03), w: 180, h: 180 },

    // 状态精灵 — 32x32（动画帧）
    'states/idle':      { x: Math.floor(W * 0.00), y: Math.floor(H * 0.55), w: 120, h: 120 },
    'states/thinking':  { x: Math.floor(W * 0.08), y: Math.floor(H * 0.55), w: 120, h: 120 },
    'states/tool':      { x: Math.floor(W * 0.16), y: Math.floor(H * 0.55), w: 120, h: 120 },
    'states/success':   { x: Math.floor(W * 0.24), y: Math.floor(H * 0.55), w: 120, h: 120 },
    'states/error':     { x: Math.floor(W * 0.32), y: Math.floor(H * 0.55), w: 120, h: 120 },
  };

  // 确保输出目录存在
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(STATES_DIR, { recursive: true });

  // 逐个裁剪
  for (const [name, crop] of Object.entries(crops)) {
    const outputPath = path.join(OUTPUT_DIR, name + '.png');

    try {
      await sharp(SOURCE)
        .extract({ left: crop.x, top: crop.y, width: crop.w, height: crop.h })
        .resize(64, 64, { fit: 'inside', withoutEnlargement: true })
        .png()
        .toFile(outputPath);

      console.log(`  ✅ ${name}.png (${crop.w}x${crop.h} → 64x64)`);
    } catch (e) {
      console.log(`  ❌ ${name}.png 失败: ${e.message}`);
    }
  }

  console.log('\n提取完成！');
  console.log('如果位置不对，调整 crops 坐标后重新运行。');
}

main().catch(e => {
  console.error('失败:', e.message);
  process.exit(1);
});
