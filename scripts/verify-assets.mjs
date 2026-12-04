#!/usr/bin/env node
/**
 * scripts/verify-assets.mjs [防線 1：真實圖片防線]
 * 驗證 data/products.json 每一筆 LIVE 商品皆有真實非 SVG 商品圖，
 * 存在於 images/products/、副檔名限 .webp/.jpg/.png、檔案非空且解析度 >= 600px。
 * 嚴禁自動產生任何假圖或佔位圖繞過檢查。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PRODUCTS_JSON = path.join(ROOT_DIR, 'data', 'products.json');
const IMAGES_DIR = path.join(ROOT_DIR, 'images', 'products');

const ALLOWED_EXTS = new Set(['.webp', '.jpg', '.jpeg', '.png']);
const MIN_DIMENSION = 600;

function readPngDimensions(buf) {
  if (buf.length < 24) return null;
  if (
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47
  ) {
    return null;
  }
  return {
    format: 'png',
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function readJpegDimensions(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    offset += 2;
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01) continue;
    if (marker >= 0xd0 && marker <= 0xd7) continue;
    if (offset + 2 > buf.length) break;
    const len = buf.readUInt16BE(offset);
    if (len < 2 || offset + len > buf.length) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 7 < buf.length) {
      return {
        format: 'jpeg',
        height: buf.readUInt16BE(offset + 3),
        width: buf.readUInt16BE(offset + 5),
      };
    }
    offset += len;
  }
  return null;
}

function readWebpDimensions(buf) {
  if (buf.length < 30) return null;
  if (
    buf.toString('ascii', 0, 4) !== 'RIFF' ||
    buf.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    return null;
  }
  const chunkType = buf.toString('ascii', 12, 16);
  if (chunkType === 'VP8X') {
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return { format: 'webp', width, height };
  }
  if (chunkType === 'VP8 ') {
    if (buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      return { format: 'webp', width, height };
    }
  }
  if (chunkType === 'VP8L') {
    if (buf[20] === 0x2f) {
      const bits = buf.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return { format: 'webp', width, height };
    }
  }
  return null;
}

function inspectImageBuffer(buf) {
  const headText = buf.subarray(0, 256).toString('utf8').trimStart();
  if (headText.startsWith('<svg') || headText.startsWith('<?xml')) {
    return { isSvg: true };
  }
  return (
    readWebpDimensions(buf) ||
    readPngDimensions(buf) ||
    readJpegDimensions(buf) ||
    null
  );
}

function main() {
  console.log('[VERIFY 1/3] 執行真實圖片防線檢查（verify-assets.mjs）...');

  if (!fs.existsSync(PRODUCTS_JSON)) {
    console.error(
      '[FAIL] 找不到 data/products.json，請先設定 .env 中的 GOOGLE_SHEET_ID 並執行 npm run sync。'
    );
    process.exit(1);
  }

  let products;
  try {
    products = JSON.parse(fs.readFileSync(PRODUCTS_JSON, 'utf8'));
  } catch (err) {
    console.error(`[FAIL] data/products.json 解析失敗：${err.message}`);
    process.exit(1);
  }

  if (!Array.isArray(products) || products.length === 0) {
    console.error(
      '[FAIL] data/products.json 目前無任何 LIVE 商品。請先設定 .env 中的 GOOGLE_SHEET_ID 並執行 npm run sync。'
    );
    process.exit(1);
  }

  // Also ensure no SVG files exist inside images/products/
  if (fs.existsSync(IMAGES_DIR)) {
    const svgFiles = fs
      .readdirSync(IMAGES_DIR)
      .filter((f) => path.extname(f).toLowerCase() === '.svg');
    if (svgFiles.length > 0) {
      console.error(
        `[FAIL] images/products/ 嚴禁存放 SVG 假商品圖：${svgFiles.join(', ')}`
      );
      process.exit(1);
    }
  }

  const missingFiles = [];
  const invalidErrors = [];

  for (const product of products) {
    if (String(product.status || '').toUpperCase() !== 'LIVE') continue;

    const imgRel =
      product.image || `./images/products/${product.product_id}.webp`;
    if (imgRel.startsWith('/')) {
      invalidErrors.push(
        `${product.product_id}: 禁止使用根路徑 (${imgRel})，須改為相對路徑 ./images/products/...`
      );
      continue;
    }

    const fileName = path.basename(imgRel);
    const ext = path.extname(fileName).toLowerCase();
    if (ext === '.svg' || !ALLOWED_EXTS.has(ext)) {
      invalidErrors.push(
        `${product.product_id}: 不允許的副檔名 (${fileName})，僅允許 .webp / .jpg / .png`
      );
      continue;
    }

    const fullPath = path.join(IMAGES_DIR, fileName);
    if (!fs.existsSync(fullPath)) {
      missingFiles.push(fileName);
      continue;
    }

    const stat = fs.statSync(fullPath);
    if (stat.size === 0) {
      invalidErrors.push(`${product.product_id}: 圖片檔案為空 (${fileName})`);
      continue;
    }

    const buf = fs.readFileSync(fullPath);
    const info = inspectImageBuffer(buf);
    if (!info) {
      invalidErrors.push(
        `${product.product_id}: 無法辨識為有效的 WebP/JPG/PNG 點陣圖 (${fileName})`
      );
      continue;
    }
    if (info.isSvg) {
      invalidErrors.push(
        `${product.product_id}: 偵測到偽裝為點陣圖的 SVG 檔案 (${fileName})，嚴禁使用 SVG 假圖！`
      );
      continue;
    }
    if (info.width < MIN_DIMENSION || info.height < MIN_DIMENSION) {
      invalidErrors.push(
        `${product.product_id}: 圖片解析度不足 (${fileName}: ${info.width}x${info.height}，最低要求 ${MIN_DIMENSION}x${MIN_DIMENSION})`
      );
    }
  }

  if (missingFiles.length > 0 || invalidErrors.length > 0) {
    if (missingFiles.length > 0) {
      console.error(
        `[FAIL] 缺少 ${missingFiles.length} 張 LIVE 商品實拍圖，請放入：${missingFiles.join(
          ', '
        )}`
      );
      console.error(
        '       操作提示：請將對應真實商品實拍原圖放入 raw-images/ 後執行 npm run images，或直接將 >=600x600px 實拍圖放入 images/products/。'
      );
    }
    for (const msg of invalidErrors) {
      console.error(`[FAIL] ${msg}`);
    }
    process.exit(1);
  }

  console.log(
    `[PASS] 所有 ${products.length} 筆 LIVE 商品皆已通過真實非 SVG 實拍圖與 >=600px 尺寸驗證。`
  );
}

main();
