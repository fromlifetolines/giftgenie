#!/usr/bin/env node
/**
 * scripts/verify-and-build.mjs (CHABIAO v3.2)
 * 1. 清除任何殘留 ./topics/ 薄內容頁，sitemap.xml 收斂為僅收錄首頁
 * 2. 執行靜態合規與安全熔斷掃描（全程零自動點擊追蹤連結）
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const SITE_ORIGIN = 'https://fromlifetolines.github.io/giftgenie';

const FORBIDDEN_TERMS = [
  '幫我點一下',
  '請點選連結',
  '點連結賺回饋',
  '點連結送回饋',
  '營運透視',
  '月入10萬',
  '月入 10 萬',
  '分潤排除',
  'X-Ray',
  'ops_private',
  '後台管理',
  'commission_range',
];

const SHORTENER_HOSTS = [
  'bit.ly',
  'reurl.cc',
  'tinyurl.com',
  'pse.is',
  'ppt.cc',
  'goo.gl',
  't.co',
  'shorturl.at',
  'is.gd',
  'ow.ly',
];

function collectFiles(dir, exts) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, exts));
    } else if (!exts || exts.has(path.extname(entry.name).toLowerCase())) {
      results.push(full);
    }
  }
  return results;
}

function getHostname(urlStr) {
  try {
    return new URL(urlStr).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function cleanTopicsAndWriteSitemap() {
  const topicsDir = path.join(ROOT_DIR, 'topics');
  if (fs.existsSync(topicsDir)) {
    fs.rmSync(topicsDir, { recursive: true, force: true });
    console.log('[CLEANUP] 已移除 ./topics/ 薄內容模板頁。');
  }

  const today = new Date().toISOString().slice(0, 10);
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${SITE_ORIGIN}/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
`;
  fs.writeFileSync(path.join(ROOT_DIR, 'sitemap.xml'), sitemap, 'utf8');

  const robots = `User-agent: *
Allow: /

Sitemap: ${SITE_ORIGIN}/sitemap.xml
`;
  fs.writeFileSync(path.join(ROOT_DIR, 'robots.txt'), robots, 'utf8');
  console.log('[SEO] sitemap.xml 已收斂為僅收錄首頁，並更新 robots.txt。');
}

function runComplianceScan() {
  console.log('[VERIFY] 執行靜態合規與安全熔斷掃描（全程零自動點擊）...');
  const violations = [];

  const indexPath = path.join(ROOT_DIR, 'index.html');
  const jsFiles = collectFiles(path.join(ROOT_DIR, 'js'), new Set(['.js', '.mjs']));
  const cssFiles = collectFiles(path.join(ROOT_DIR, 'css'), new Set(['.css']));
  const dataFiles = collectFiles(path.join(ROOT_DIR, 'data'), new Set(['.json']));
  const scanFiles = [
    ...(fs.existsSync(indexPath) ? [indexPath] : []),
    ...jsFiles,
    ...cssFiles,
    ...dataFiles,
  ];

  for (const filePath of scanFiles) {
    const rel = path.relative(ROOT_DIR, filePath);
    const content = fs.readFileSync(filePath, 'utf8');
    const lower = content.toLowerCase();

    for (const term of FORBIDDEN_TERMS) {
      if (lower.includes(term.toLowerCase())) {
        violations.push(`[禁用字詞/機密欄位] ${rel} 出現「${term}」`);
      }
    }

    if (/AIza[0-9A-Za-z_-]{35}|sk-[A-Za-z0-9]{20,}/.test(content)) {
      violations.push(`[金鑰外洩] ${rel} 偵測到疑似硬編碼 API Key`);
    }

    if (/<img[^>]+coupang/i.test(content)) {
      violations.push(`[酷澎商標違規] ${rel} 偵測到疑似酷澎商標 <img>`);
    }

    if (rel === 'index.html' || rel.startsWith('js/')) {
      if (/(?:href|src)=["']\/(?:css|js|data|config|images)\//.test(content)) {
        violations.push(`[路徑鐵律] ${rel} 禁止使用根路徑 /...，須改用 ./`);
      }
      if (/\?q=\$\{encodeURIComponent/.test(content)) {
        violations.push(`[未驗證深連結] ${rel} 殘留未驗證的 ?q= 字串拼接邏輯`);
      }
    }
  }

  // Transparent disclosure in index.html
  if (!fs.existsSync(indexPath)) {
    violations.push('[缺檔] 找不到 index.html');
  } else {
    const html = fs.readFileSync(indexPath, 'utf8');
    for (const snippet of ['廣告合作與利益揭露', '蝦皮', '酷澎', 'Affiliates.one']) {
      if (!html.includes(snippet)) {
        violations.push(`[合規揭露缺失] index.html 缺少「${snippet}」`);
      }
    }
  }

  // Check offers.json (Coupang id=6434 logo & shorteners)
  const offersPath = path.join(ROOT_DIR, 'data', 'offers.json');
  if (fs.existsSync(offersPath)) {
    const offers = JSON.parse(fs.readFileSync(offersPath, 'utf8'));
    for (const o of offers) {
      if (Number(o.id) === 6434 && String(o.brand_image_url || '').trim() !== '') {
        violations.push('[酷澎商標違規] offers.json 中 id=6434 的 brand_image_url 必須為空字串');
      }
      const host = getHostname(o.tracking_url || '');
      if (SHORTENER_HOSTS.some((s) => host === s || host.endsWith(`.${s}`))) {
        violations.push(`[縮網址違規] offer ${o.id} 禁止使用第三方縮網址`);
      }
    }
  }

  // Check catalog.json (no Coupang hardcoded price, no SVG images, no shorteners)
  const catalogPath = path.join(ROOT_DIR, 'data', 'catalog.json');
  if (fs.existsSync(catalogPath)) {
    const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    for (const item of catalog) {
      if (Number(item.offer_id) === 6434 && item.price_twd !== null) {
        violations.push(`[酷澎價格違規] catalog item ${item.id} 禁止寫死酷澎價格`);
      }
      if (/\.svg(?:\?|$)/i.test(String(item.image_url || ''))) {
        violations.push(`[假圖違規] catalog item ${item.id} 不得使用 SVG 商品圖`);
      }
      const host = getHostname(item.tracking_url || '');
      if (SHORTENER_HOSTS.some((s) => host === s || host.endsWith(`.${s}`))) {
        violations.push(`[縮網址違規] catalog item ${item.id} 禁止使用第三方縮網址`);
      }
    }
  }

  if (violations.length > 0) {
    console.error(`[FAIL] 合規熔斷器攔截到 ${violations.length} 項違規：`);
    for (const v of violations) console.error(`       - ${v}`);
    process.exit(1);
  }

  console.log('[PASS] 合規與安全熔斷掃描全數通過！');
}

function main() {
  cleanTopicsAndWriteSitemap();
  runComplianceScan();
}

main();
