#!/usr/bin/env node
/**
 * scripts/process-images.mjs
 * 將 raw-images/ 內的真實商品原圖批次中心裁切為 800x800 (1:1) WebP 輸出至 images/products/
 * 嚴禁處理或產生 SVG 假商品圖。
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT_DIR, 'raw-images');
const OUT_DIR = path.join(ROOT_DIR, 'images', 'products');

const ALLOWED_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.heic',
  '.avif',
  '.tif',
  '.tiff',
]);

function hasBinary(bin) {
  try {
    execFileSync('which', [bin], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function hasFfmpegWebp() {
  if (!hasBinary('ffmpeg')) return false;
  try {
    const out = execFileSync('ffmpeg', ['-hide_banner', '-encoders'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.includes('libwebp');
  } catch {
    return false;
  }
}
function convertWithFfmpeg(srcPath, destPath) {
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      srcPath,
      '-vf',
      'crop=min(iw\\,ih):min(iw\\,ih),scale=800:800:flags=lanczos',
      '-c:v',
      'libwebp',
      '-quality',
      '86',
      '-compression_level',
      '5',
      destPath,
    ],
    { stdio: 'pipe' }
  );
}

function convertWithSipsAndCwebp(srcPath, destPath) {
  const tmpPng = `${destPath}.tmp.png`;
  try {
    // Get original dimensions via sips
    const out = execFileSync(
      'sips',
      ['-g', 'pixelWidth', '-g', 'pixelHeight', srcPath],
      { encoding: 'utf8' }
    );
    const wMatch = out.match(/pixelWidth:\s*(\d+)/);
    const hMatch = out.match(/pixelHeight:\s*(\d+)/);
    const w = wMatch ? Number(wMatch[1]) : 800;
    const h = hMatch ? Number(hMatch[1]) : 800;
    const side = Math.min(w, h);

    execFileSync(
      'sips',
      [
        '-s',
        'format',
        'png',
        '--cropToHeightWidth',
        String(side),
        String(side),
        srcPath,
        '--out',
        tmpPng,
      ],
      { stdio: 'pipe' }
    );
    execFileSync(
      'sips',
      ['--resampleHeightWidth', '800', '800', tmpPng],
      { stdio: 'pipe' }
    );
    execFileSync('cwebp', ['-q', '86', tmpPng, '-o', destPath], {
      stdio: 'pipe',
    });
  } finally {
    if (fs.existsSync(tmpPng)) fs.unlinkSync(tmpPng);
  }
}

function main() {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const entries = fs
    .readdirSync(RAW_DIR, { withFileTypes: true })
    .filter((d) => d.isFile() && !d.name.startsWith('.'));

  if (entries.length === 0) {
    console.log(
      '[IMAGES] raw-images/ 目前沒有原圖。請將商品實拍原圖（檔名對應 {product_id}.jpg/.png/.webp）放入 raw-images/ 後重跑 npm run images。'
    );
    return;
  }

  const useFfmpeg = hasFfmpegWebp();
  const useSipsCwebp = hasBinary('sips') && hasBinary('cwebp');

  if (!useFfmpeg && !useSipsCwebp) {
    console.error(
      '[ERROR] 系統缺少支援 libwebp 的 ffmpeg 或 (sips + cwebp)，無法轉換 800x800 WebP 圖片。'
    );
    process.exit(1);
  }

  let processed = 0;
  let rejectedSvg = 0;

  for (const entry of entries) {
    const ext = path.extname(entry.name).toLowerCase();
    const stem = path.basename(entry.name, ext);
    const srcPath = path.join(RAW_DIR, entry.name);

    if (ext === '.svg') {
      console.error(
        `[BLOCKED] 拒絕處理 SVG 檔案：${entry.name}（嚴禁使用 SVG 線條或插畫取代真實商品照片）`
      );
      rejectedSvg += 1;
      continue;
    }

    if (!ALLOWED_EXTS.has(ext)) {
      console.warn(`[SKIP] 略過不支援的格式：${entry.name}`);
      continue;
    }

    const destPath = path.join(OUT_DIR, `${stem}.webp`);
    if (useFfmpeg) {
      convertWithFfmpeg(srcPath, destPath);
    } else {
      convertWithSipsAndCwebp(srcPath, destPath);
    }
    const stat = fs.statSync(destPath);
    console.log(
      `[OK] ${entry.name} -> images/products/${stem}.webp (800x800 WebP, ${(
        stat.size / 1024
      ).toFixed(1)} KB)`
    );
    processed += 1;
  }

  if (rejectedSvg > 0) {
    process.exit(1);
  }

  console.log(`[IMAGES] 完成！共轉換 ${processed} 張 1:1 WebP 實拍圖。`);
}

main();
