#!/usr/bin/env node
/**
 * scripts/auto-fetch-images.mjs
 * 1. 執行 node scripts/sync-sheets.mjs 取得最新 data/products.json
 * 2. 讀取每一筆 status === 'LIVE' 商品的 image_url
 * 3. 透過 HTTPS 下載真實商品圖片串流至 raw-images/{product_id}.jpg
 * 4. 預設自動呼叫 scripts/process-images.mjs 轉為 800x800 1:1 WebP
 *    （傳入 --no-process 時僅下載，供 npm run images 串接使用）
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_PRODUCTS = path.join(ROOT_DIR, 'data', 'products.json');
const RAW_DIR = path.join(ROOT_DIR, 'raw-images');

function getWikimediaFallbackUrls(imageUrl) {
  const candidates = [imageUrl];
  if (/^https:\/\/upload\.wikimedia\.org\/.+\/thumb\/.+\/\d+px-[^/]+$/i.test(imageUrl)) {
    for (const width of [960, 1280]) {
      const alt = imageUrl.replace(/\/\d+px-([^/]+)$/, `/${width}px-$1`);
      if (!candidates.includes(alt)) candidates.push(alt);
    }
  }
  return candidates;
}

async function downloadSingleUrl(imageUrl, destPath) {
  const parsed = new URL(imageUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error(`僅允許 HTTPS 圖片網址：${imageUrl}`);
  }

  const ua = 'CHABIAO/2.1 (https://github.com/fromlifetolines/giftgenie)';
  const tmpPath = `${destPath}.tmp`;
  try {
    let downloadedViaFetch = false;
    try {
      const res = await fetch(imageUrl, {
        redirect: 'follow',
        headers: {
          'User-Agent': ua,
          Accept: 'image/webp,image/avif,image/png,image/jpeg,image/*,*/*;q=0.8',
        },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const contentType = String(res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('svg') || contentType.includes('html')) {
        throw new Error(`拒絕非點陣圖內容 (${contentType})`);
      }
      if (!res.body) {
        throw new Error('回應串流為空');
      }
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmpPath));
      downloadedViaFetch = true;
    } catch (fetchErr) {
      if (fetchErr.message.startsWith('HTTP ') || fetchErr.message.startsWith('拒絕非點陣圖')) {
        throw fetchErr;
      }
      execFileSync(
        'curl',
        ['-fsSL', '-A', ua, '-o', tmpPath, imageUrl],
        { stdio: 'pipe' }
      );
      downloadedViaFetch = true;
    }

    if (!downloadedViaFetch || !fs.existsSync(tmpPath)) {
      throw new Error('圖片下載失敗');
    }

    const head = fs.readFileSync(tmpPath).subarray(0, 256).toString('utf8').trimStart();
    if (head.startsWith('<svg') || head.startsWith('<?xml') || /^<!doctype/i.test(head)) {
      throw new Error('偵測到 SVG 或 HTML 偽裝內容，已拒絕寫入');
    }
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    throw err;
  }
}

async function downloadImageStream(imageUrl, destPath) {
  const candidates = getWikimediaFallbackUrls(imageUrl);
  let lastErr;
  for (const url of candidates) {
    try {
      await downloadSingleUrl(url, destPath);
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function main() {
  const skipProcess = process.argv.includes('--no-process');

  console.log('[AUTO-FETCH 1/3] 同步 Google Sheets 取得最新 products.json...');
  execFileSync('node', [path.join(__dirname, 'sync-sheets.mjs')], {
    stdio: 'inherit',
  });

  if (!fs.existsSync(DATA_PRODUCTS)) {
    throw new Error('找不到 data/products.json，無法取得商品圖片清單。');
  }

  const products = JSON.parse(fs.readFileSync(DATA_PRODUCTS, 'utf8'));
  const liveProducts = products.filter(
    (p) => String(p.status || '').toUpperCase() === 'LIVE'
  );

  fs.mkdirSync(RAW_DIR, { recursive: true });

  console.log(
    `[AUTO-FETCH 2/3] 開始檢查 ${liveProducts.length} 筆 LIVE 商品之 image_url...`
  );

  let downloaded = 0;
  let skipped = 0;
  const failures = [];

  for (const product of liveProducts) {
    const pid = product.product_id;
    const imageUrl = String(product.image_url || '').trim();
    if (!imageUrl) {
      console.warn(`[SKIP] ${pid} 未填寫 image_url，略過自動下載。`);
      skipped += 1;
      continue;
    }

    const destPath = path.join(RAW_DIR, `${pid}.jpg`);
    try {
      await downloadImageStream(imageUrl, destPath);
      const sizeKb = (fs.statSync(destPath).size / 1024).toFixed(1);
      console.log(`[DOWNLOADED] ${pid} -> raw-images/${pid}.jpg (${sizeKb} KB)`);
      downloaded += 1;
    } catch (err) {
      console.error(`[FAIL] ${pid} 下載失敗 (${imageUrl})：${err.message}`);
      failures.push(`${pid}: ${err.message}`);
    }
  }

  console.log(
    `[AUTO-FETCH] 下載完成：成功 ${downloaded} 筆、略過 ${skipped} 筆、失敗 ${failures.length} 筆。`
  );

  if (failures.length > 0) {
    throw new Error(`部分商品圖片下載失敗：\n  - ${failures.join('\n  - ')}`);
  }

  if (!skipProcess) {
    console.log('[AUTO-FETCH 3/3] 呼叫 scripts/process-images.mjs 轉為 800x800 WebP...');
    execFileSync('node', [path.join(__dirname, 'process-images.mjs')], {
      stdio: 'inherit',
    });
  }
}

main().catch((err) => {
  console.error(`[ERROR] auto-fetch-images 失敗：${err.message}`);
  process.exit(1);
});
