#!/usr/bin/env node
/**
 * scripts/build-seo-and-verify.mjs
 * 1. Programmatic SEO 生成：依 config/seo-topics.json 產出 ./topics/{slug}.html、sitemap.xml、robots.txt
 * 2. 合規與安全熔斷檢查（嚴禁自動發 HTTP 請求點擊聯盟連結！）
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

const DISCLOSURE_SNIPPETS = [
  '廣告合作與利益揭露',
  '蝦皮分潤',
  '酷澎分潤',
  'Affiliates.one',
];

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getHostname(urlStr) {
  try {
    return new URL(urlStr).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function renderTopicHtml(topic) {
  const safeTitle = escapeHtml(topic.title);
  const safeDesc = escapeHtml(topic.description);
  const safeKeyword = escapeHtml(topic.keyword);
  const canonicalUrl = `${SITE_ORIGIN}/topics/${encodeURIComponent(topic.slug)}.html`;

  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} — CHABIAO 跨平台即時比價</title>
  <meta name="description" content="${safeDesc}" />
  <link rel="canonical" href="${canonicalUrl}" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link
    href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Noto+Sans+TC:wght@400;500;600&display=swap"
    rel="stylesheet"
  />
  <link rel="stylesheet" href="../css/tokens.css" />
  <link rel="stylesheet" href="../css/layout.css" />
  <link rel="stylesheet" href="../css/motion.css" />
</head>
<body data-base-prefix=".." data-initial-query="${safeKeyword}">
  <main class="container">
    <!-- 1. Hero 一秒比價大搜尋框 -->
    <header class="hero">
      <div class="hero__top">
        <a class="brand-wordmark" href="../index.html" aria-label="回到 CHABIAO 首頁">
          CHABIAO<span class="brand-wordmark__dot">.</span>
          <span class="brand-wordmark__sub">跨平台一秒比價直達</span>
        </a>
        <a class="sync-pill" href="../index.html">← 回比價首頁</a>
      </div>

      <h1 class="topic-heading">${safeTitle}</h1>
      <p class="topic-lead">${safeDesc}</p>

      <form class="search-bar" id="search-form" role="search" novalidate>
        <svg
          class="search-bar__icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <label for="search-input" class="sr-only">輸入商品或旅遊關鍵字立即比價</label>
        <input
          type="search"
          id="search-input"
          class="search-bar__input"
          placeholder="輸入任何商品、型號或旅遊票券（例如 Switch 2、日本 eSIM）"
          value="${safeKeyword}"
          autocomplete="off"
        />
        <button
          type="button"
          id="search-clear"
          class="search-bar__clear"
          aria-label="清除搜尋字詞"
          hidden
        >
          ✕
        </button>
        <button
          type="submit"
          class="search-bar__submit magnetic-cta"
          aria-label="立即比價"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M5 12h14" />
            <path d="M13 6l6 6-6 6" />
          </svg>
        </button>
      </form>

      <div class="chip-row" id="quick-chips" role="list" aria-label="熱門一鍵快搜"></div>
    </header>

    <!-- 2. 即時跨平台比價結果區 -->
    <section class="section section--first" id="compare-section" aria-labelledby="compare-heading">
      <div class="section__head">
        <h2 class="section__title" id="compare-heading">即時跨平台比價結果</h2>
        <span class="section__meta" id="compare-meta"></span>
      </div>
      <div class="fuzzy-banner" id="fuzzy-banner" hidden role="status">
        <span id="fuzzy-banner-text"></span>
      </div>
      <div class="product-grid" id="matched-feed-grid" hidden></div>
      <div class="route-grid" id="route-grid"></div>
      <div class="copy-toast" id="copy-toast" hidden role="status"></div>
    </section>

    <!-- 3. 每日自動更新真實優惠與熱銷牆 -->
    <section class="section" id="auto-feed-section" hidden aria-labelledby="feed-heading">
      <div class="section__head">
        <h2 class="section__title" id="feed-heading">每日自動更新真實優惠</h2>
        <span class="section__meta" id="feed-meta"></span>
      </div>
      <div class="product-grid" id="auto-feed-grid"></div>
    </section>

    <footer class="site-footer" aria-label="廣告合作與利益揭露">
      <div class="site-footer__inner">
        <p class="site-footer__disclosure">
          廣告合作與利益揭露：本站含蝦皮分潤、酷澎分潤及 Affiliates.one 聯盟行銷連結，透過連結購買不會讓您多付任何費用，本站可能獲得分潤以維持免費比價工具運作。商品實際價格、庫存與配送條件以各賣場及旅遊平台官方即時頁面為準。
        </p>
        <div class="site-footer__meta">
          <span>CHABIAO 跨平台比價導購</span>
          <a href="../index.html">返回主站</a>
        </div>
      </div>
    </footer>
  </main>

  <script type="module" src="../js/app.js"></script>
</body>
</html>
`;
}

function generateSeoOutputs(topics) {
  const topicsDir = path.join(ROOT_DIR, 'topics');
  fs.mkdirSync(topicsDir, { recursive: true });

  // Clean stale topic files not in config
  const validSlugs = new Set(topics.map((t) => `${t.slug}.html`));
  for (const file of fs.readdirSync(topicsDir)) {
    if (file.endsWith('.html') && !validSlugs.has(file)) {
      fs.unlinkSync(path.join(topicsDir, file));
    }
  }

  for (const topic of topics) {
    const outPath = path.join(topicsDir, `${topic.slug}.html`);
    fs.writeFileSync(outPath, renderTopicHtml(topic), 'utf8');
  }

  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    `${SITE_ORIGIN}/`,
    ...topics.map((t) => `${SITE_ORIGIN}/topics/${encodeURIComponent(t.slug)}.html`),
  ];

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (u, idx) => `  <url>
    <loc>${u}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${idx === 0 ? 'daily' : 'weekly'}</changefreq>
    <priority>${idx === 0 ? '1.0' : '0.8'}</priority>
  </url>`
  )
  .join('\n')}
</urlset>
`;
  fs.writeFileSync(path.join(ROOT_DIR, 'sitemap.xml'), sitemap, 'utf8');

  const robots = `User-agent: *
Allow: /

Sitemap: ${SITE_ORIGIN}/sitemap.xml
`;
  fs.writeFileSync(path.join(ROOT_DIR, 'robots.txt'), robots, 'utf8');

  console.log(
    `[SEO] 已生成 ${topics.length} 個主題落地頁至 ./topics/，並更新 sitemap.xml 與 robots.txt。`
  );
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

function runComplianceAndSecurityAudit() {
  console.log('[VERIFY] 執行合規熔斷與靜態安全掃描（全程零自動點擊）...');
  const violations = [];

  const indexPath = path.join(ROOT_DIR, 'index.html');
  const topicFiles = collectFiles(path.join(ROOT_DIR, 'topics'), new Set(['.html']));
  const jsFiles = collectFiles(path.join(ROOT_DIR, 'js'), new Set(['.js', '.mjs']));
  const cssFiles = collectFiles(path.join(ROOT_DIR, 'css'), new Set(['.css']));
  const dataFiles = collectFiles(path.join(ROOT_DIR, 'data'), new Set(['.json']));
  const configFiles = collectFiles(path.join(ROOT_DIR, 'config'), new Set(['.json']));

  const htmlFiles = [
    ...(fs.existsSync(indexPath) ? [indexPath] : []),
    ...topicFiles,
  ];
  const allScanFiles = [...htmlFiles, ...jsFiles, ...cssFiles, ...dataFiles, ...configFiles];

  for (const filePath of allScanFiles) {
    const rel = path.relative(ROOT_DIR, filePath);
    const content = fs.readFileSync(filePath, 'utf8');
    const lower = content.toLowerCase();

    for (const term of FORBIDDEN_TERMS) {
      if (lower.includes(term.toLowerCase())) {
        violations.push(`[禁用字詞] ${rel} 出現禁用字詞「${term}」`);
      }
    }

    if (/AIza[0-9A-Za-z_-]{35}|sk-[A-Za-z0-9]{20,}/.test(content)) {
      violations.push(`[金鑰外洩] ${rel} 偵測到疑似硬編碼 API Key`);
    }

    if (/<img[^>]+coupang/i.test(content)) {
      violations.push(`[酷澎商標違規] ${rel} 偵測到疑似酷澎商標 <img>`);
    }
  }

  // Verify disclosure in index.html & every topic page
  if (!fs.existsSync(indexPath)) {
    violations.push('[缺檔] 找不到 index.html');
  }
  for (const htmlFile of htmlFiles) {
    const rel = path.relative(ROOT_DIR, htmlFile);
    const html = fs.readFileSync(htmlFile, 'utf8');
    for (const snippet of DISCLOSURE_SNIPPETS) {
      if (!html.includes(snippet)) {
        violations.push(`[合規揭露缺失] ${rel} 缺少「${snippet}」`);
      }
    }
    if (/(?:href|src)=["']\/(?:css|js|data|config|topics|images)\//.test(html)) {
      violations.push(`[路徑鐵律] ${rel} 不可使用根路徑 /...，須使用相對路徑 ./ 或 ../`);
    }
  }

  // Check images/ for Coupang logo or SVG product files
  for (const imgPath of collectFiles(path.join(ROOT_DIR, 'images'), null)) {
    const base = path.basename(imgPath).toLowerCase();
    if (base.includes('coupang') || base.includes('酷澎')) {
      violations.push(`[酷澎商標違規] images/ 不得存放酷澎商標圖檔：${base}`);
    }
    if (base.endsWith('.svg')) {
      violations.push(`[假圖違規] images/ 不得存放 SVG 假商品圖：${base}`);
    }
  }

  // Validate affiliate-routes.json (no shorteners, valid Coupang/Shopee prefixes when filled)
  const routesPath = path.join(ROOT_DIR, 'config', 'affiliate-routes.json');
  if (fs.existsSync(routesPath)) {
    const routes = JSON.parse(fs.readFileSync(routesPath, 'utf8'));
    for (const [key, val] of Object.entries(routes)) {
      const urlStr = String(val || '').trim();
      if (!urlStr) continue; // Empty string is valid unconfigured state
      if (!urlStr.startsWith('https://')) {
        violations.push(`[網址合規] ${key} 必須使用 https://`);
        continue;
      }
      const host = getHostname(urlStr);
      if (SHORTENER_HOSTS.some((s) => host === s || host.endsWith(`.${s}`))) {
        violations.push(`[縮網址違規] ${key} 禁止使用第三方縮網址 (${host})`);
      }
      if (key === 'coupang_affiliate_url' && !urlStr.startsWith('https://link.tw.coupang.com/')) {
        violations.push(`[酷澎連結違規] coupang_affiliate_url 必須以 https://link.tw.coupang.com/ 開頭`);
      }
      if (
        key === 'shopee_affiliate_url' &&
        !urlStr.startsWith('https://s.shopee.tw/') &&
        !urlStr.startsWith('https://shope.ee/')
      ) {
        violations.push(`[蝦皮連結違規] shopee_affiliate_url 必須為蝦皮原生短連結`);
      }
    }
  }

  // Validate data/feed.json
  const feedPath = path.join(ROOT_DIR, 'data', 'feed.json');
  if (fs.existsSync(feedPath)) {
    const feed = JSON.parse(fs.readFileSync(feedPath, 'utf8'));
    if (!Array.isArray(feed)) {
      violations.push('[格式錯誤] data/feed.json 必須為陣列');
    } else {
      for (const item of feed) {
        const host = getHostname(item.affiliate_url || '');
        if (SHORTENER_HOSTS.some((s) => host === s || host.endsWith(`.${s}`))) {
          violations.push(`[縮網址違規] feed item ${item.id} 禁止使用第三方縮網址`);
        }
        if (/酷澎|coupang/i.test(String(item.platform || ''))) {
          if (/(?:NT\$|\$)\s*\d[\d,]*/i.test(String(item.price_note || ''))) {
            violations.push(`[酷澎價格違規] feed item ${item.id} 禁止寫死台幣價格`);
          }
        }
      }
    }
  }

  if (violations.length > 0) {
    console.error(`[FAIL] 合規熔斷器攔截到 ${violations.length} 項違規：`);
    for (const v of violations) console.error(`       - ${v}`);
    process.exit(1);
  }

  console.log('[PASS] Programmatic SEO 生成與合規防線全數通過！');
}

function main() {
  const topicsPath = path.join(ROOT_DIR, 'config', 'seo-topics.json');
  const topics = JSON.parse(fs.readFileSync(topicsPath, 'utf8'));
  generateSeoOutputs(topics);
  runComplianceAndSecurityAudit();
}

main();
