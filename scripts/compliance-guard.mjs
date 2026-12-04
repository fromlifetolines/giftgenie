#!/usr/bin/env node
/**
 * scripts/compliance-guard.mjs [防線 2：酷澎／蝦皮／公平會合規熔斷器]
 * 靜態掃描 index.html、js/、css/、data/*.json，任一違規直接熔斷失敗。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const FORBIDDEN_TERMS = [
  '幫我點一下',
  '請點選連結',
  '點連結送回饋',
  '點連結賺回饋',
  '營運透視',
  '月入10萬',
  '月入 10 萬',
  '分潤排除',
  'X-Ray',
  'ops_private',
  '後台管理',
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

function loadSecretValuesFromEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  const secrets = [];
  if (fs.existsSync(envPath)) {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed
        .slice(eqIdx + 1)
        .trim()
        .replace(/^['"]|['"]$/g, '');
      if (
        (key === 'GOOGLE_SHEET_ID' || key === 'AFFILIATES_ONE_API_KEY') &&
        val.length >= 8
      ) {
        secrets.push({ key, val });
      }
    }
  }
  for (const key of ['GOOGLE_SHEET_ID', 'AFFILIATES_ONE_API_KEY']) {
    const val = String(process.env[key] || '').trim();
    if (val.length >= 8 && !secrets.some((s) => s.val === val)) {
      secrets.push({ key, val });
    }
  }
  return secrets;
}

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

function main() {
  console.log('[VERIFY 2/3] 執行酷澎／蝦皮／公平會合規熔斷掃描（compliance-guard.mjs）...');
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

  const envSecrets = loadSecretValuesFromEnv();

  // 1. Forbidden terms + secrets + root-path checks
  for (const filePath of scanFiles) {
    const rel = path.relative(ROOT_DIR, filePath);
    const content = fs.readFileSync(filePath, 'utf8');
    const lowerContent = content.toLowerCase();

    for (const term of FORBIDDEN_TERMS) {
      if (lowerContent.includes(term.toLowerCase())) {
        violations.push(`[禁用字詞] ${rel} 出現禁用字詞「${term}」`);
      }
    }

    // Secret leak check
    for (const secret of envSecrets) {
      if (content.includes(secret.val)) {
        violations.push(`[機密外洩] ${rel} 偵測到環境變數 ${secret.key} 的真實值`);
      }
    }

    if (
      rel === 'index.html' ||
      rel.startsWith('js/') ||
      rel.startsWith('data/')
    ) {
      if (
        /GOOGLE_SHEET_ID|AFFILIATES_ONE_API_KEY|docs\.google\.com\/spreadsheets/i.test(
          content
        )
      ) {
        violations.push(
          `[機密隔離違規] ${rel} 不得出現 GOOGLE_SHEET_ID、AFFILIATES_ONE_API_KEY 或 Google Sheets 試算表網址`
        );
      }
      if (/AIza[0-9A-Za-z_-]{35}|sk-[A-Za-z0-9]{20,}/.test(content)) {
        violations.push(`[金鑰外洩] ${rel} 偵測到疑似硬編碼 API Key`);
      }
    }

    // Relative path check for GitHub Pages /giftgenie/ subpath
    if (rel === 'index.html' || rel.startsWith('js/')) {
      if (
        /(?:href|src)=["']\/(?:css|js|data|images)\//.test(content) ||
        /fetch\(\s*['"`]\/(?:data|images)\//.test(content)
      ) {
        violations.push(
          `[路徑鐵律違規] ${rel} 偵測到寫死根路徑 (/css|/js|/data|/images)，請改為相對路徑 ./`
        );
      }
    }

    // Coupang logo image check
    if (/<img[^>]+coupang/i.test(content)) {
      violations.push(`[酷澎商標違規] ${rel} 偵測到疑似酷澎商標圖檔 <img>`);
    }
  }

  // 2. Check images/ directory for Coupang trademark filenames
  const imageFiles = collectFiles(path.join(ROOT_DIR, 'images'), null);
  for (const imgPath of imageFiles) {
    const base = path.basename(imgPath).toLowerCase();
    if (base.includes('coupang') || base.includes('酷澎')) {
      violations.push(
        `[酷澎商標違規] images/ 目錄不得存放酷澎商標圖檔：${path.relative(
          ROOT_DIR,
          imgPath
        )}`
      );
    }
  }

  // 3. Mandatory transparent disclosure in index.html
  if (!fs.existsSync(indexPath)) {
    violations.push('[缺檔] 找不到 index.html');
  } else {
    const html = fs.readFileSync(indexPath, 'utf8');
    const requiredDisclosureSnippets = [
      '廣告合作與利益揭露',
      '蝦皮分潤',
      '酷澎分潤',
      'Affiliates.one',
    ];
    for (const snippet of requiredDisclosureSnippets) {
      if (!html.includes(snippet)) {
        violations.push(
          `[合規揭露缺失] index.html 缺少必要揭露文字：「${snippet}」`
        );
      }
    }
  }

  // 4. Offers URL & platform compliance audit
  const offersPath = path.join(ROOT_DIR, 'data', 'offers.json');
  if (fs.existsSync(offersPath)) {
    let offers = [];
    try {
      offers = JSON.parse(fs.readFileSync(offersPath, 'utf8'));
    } catch (err) {
      violations.push(`[JSON 錯誤] data/offers.json 解析失敗：${err.message}`);
    }

    for (const offer of offers) {
      const id = offer.offer_id || offer.product_id || 'unknown';
      const platform = String(offer.platform || '');
      const urlStr = String(offer.affiliate_url || '').trim();
      const host = getHostname(urlStr);

      if (!urlStr.startsWith('https://')) {
        violations.push(`[網址合規] offer ${id} 必須為 https:// 連結`);
        continue;
      }

      if (SHORTENER_HOSTS.some((s) => host === s || host.endsWith(`.${s}`))) {
        violations.push(
          `[縮網址違規] offer ${id} 禁止使用第三方縮網址 (${host})`
        );
      }

      // Coupang rules
      if (/酷澎|coupang/i.test(platform)) {
        if (offer.price_display_mode !== 'LIVE_CHECK') {
          violations.push(
            `[酷澎價格違規] offer ${id} 的 price_display_mode 必須鎖定為 LIVE_CHECK`
          );
        }
        if (/(?:NT\$|\$)\s*\d[\d,]*/i.test(String(offer.price_note || ''))) {
          violations.push(
            `[酷澎價格違規] offer ${id} 禁止在 price_note 寫死台幣價格：${offer.price_note}`
          );
        }
        if (urlStr.includes('tw.coupang.com/vp/products/')) {
          violations.push(
            `[酷澎連結違規] offer ${id} 拒絕使用原始商品頁連結 tw.coupang.com/vp/products/，必須使用 https://link.tw.coupang.com/`
          );
        }
        if (!urlStr.startsWith('https://link.tw.coupang.com/')) {
          violations.push(
            `[酷澎連結違規] offer ${id} 必須以 https://link.tw.coupang.com/ 開頭`
          );
        }
      }

      // Shopee rules
      if (/蝦皮|shopee/i.test(platform)) {
        const isNativeShort =
          urlStr.startsWith('https://s.shopee.tw/') ||
          urlStr.startsWith('https://shope.ee/');
        if (!isNativeShort) {
          violations.push(
            `[蝦皮連結違規] offer ${id} 必須為蝦皮原生短連結 (https://s.shopee.tw/ 或 https://shope.ee/)，拒絕首頁或非原生連結`
          );
        }
        if (/^https:\/\/(?:s\.shopee\.tw|shope\.ee|shopee\.tw)\/?$/i.test(urlStr)) {
          violations.push(`[蝦皮連結違規] offer ${id} 拒絕純首頁連結`);
        }
      }
    }
  }

  if (violations.length > 0) {
    console.error(`[FAIL] 合規熔斷器攔截到 ${violations.length} 項違規：`);
    for (const v of violations) {
      console.error(`       - ${v}`);
    }
    process.exit(1);
  }

  console.log('[PASS] 合規熔斷器全數通過（無禁用字詞、無商標/縮網址/價格違規、無金鑰外洩）。');
}

main();
