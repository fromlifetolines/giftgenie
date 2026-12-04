#!/usr/bin/env node
/**
 * scripts/expiry-and-url-audit.mjs [防線 3：效期與靜態網址稽核]
 * 硬性禁令：絕對禁止發送任何 HTTP/fetch/axios/curl 請求點擊聯盟追蹤網址，
 * 僅執行純本機靜態網址白名單檢查、過期剔除與逾 14 天標記。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');

const STALE_DAYS = 14;
const BLOCKED_SHORTENERS = new Set([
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
]);

const ALLOWED_OFFER_HOST_SUFFIXES = [
  'link.tw.coupang.com',
  's.shopee.tw',
  'shope.ee',
  'affiliates.one',
  'iban.com.tw',
  'vbtrax.com',
  'momo.dm',
  'momoshop.com.tw',
  'pchome.com.tw',
  '24h.pchome.com.tw',
  'books.com.tw',
  'apple.com',
  'nintendo.tw',
  'store.sony.com.tw',
];

function getTaipeiToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function normalizeDate(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!m) return '';
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

function isExpired(validUntil, today) {
  const d = normalizeDate(validUntil);
  return Boolean(d && d < today);
}

function isStale(verifiedAt, today) {
  const d = normalizeDate(verifiedAt);
  if (!d) return false;
  const msA = Date.parse(`${d}T00:00:00Z`);
  const msB = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(msA) || Number.isNaN(msB)) return false;
  return Math.floor((msB - msA) / (1000 * 60 * 60 * 24)) > STALE_DAYS;
}

function readJson(fileName) {
  const p = path.join(DATA_DIR, fileName);
  if (!fs.existsSync(p)) return [];
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function writeJson(fileName, data) {
  const p = path.join(DATA_DIR, fileName);
  fs.writeFileSync(p, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function isHostAllowed(host) {
  if (!host || BLOCKED_SHORTENERS.has(host)) return false;
  return ALLOWED_OFFER_HOST_SUFFIXES.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`)
  );
}

function main() {
  const today = getTaipeiToday();
  console.log(
    `[VERIFY 3/3] 執行純靜態網址白名單、效期剔除與 14 天陳舊稽核（基準日：${today}，零自動點擊）...`
  );

  const products = readJson('products.json');
  const offers = readJson('offers.json');
  const cards = readJson('cards.json');
  const promos = readJson('promos.json');

  let staleCount = 0;
  let expiredCount = 0;
  const urlErrors = [];

  // 1. Products: mark is_stale
  const auditedProducts = products.map((p) => {
    const stale = isStale(p.verified_at, today);
    if (stale) {
      staleCount += 1;
      console.warn(
        `[STALE >14d] product ${p.product_id}（${p.name}）查核日 ${p.verified_at} 已逾 ${STALE_DAYS} 天`
      );
    }
    return { ...p, is_stale: stale };
  });

  // 2. Promos: exclude expired, mark is_stale
  const auditedPromos = [];
  for (const promo of promos) {
    if (isExpired(promo.valid_until, today)) {
      expiredCount += 1;
      console.warn(
        `[EXPIRED] 剔除過期補助／優惠 ${promo.promo_id}（${promo.title}，效期 ${promo.valid_until}）`
      );
      continue;
    }
    const stale = isStale(promo.verified_at, today);
    if (stale) {
      staleCount += 1;
      console.warn(
        `[STALE >14d] promo ${promo.promo_id} 查核日 ${promo.verified_at} 已逾 ${STALE_DAYS} 天`
      );
    }
    auditedPromos.push({ ...promo, is_stale: stale });
  }

  // 3. Cards: exclude expired, mark is_stale
  const auditedCards = [];
  for (const card of cards) {
    if (isExpired(card.valid_until, today)) {
      expiredCount += 1;
      console.warn(
        `[EXPIRED] 剔除過期信用卡規則 ${card.card_id}（${card.bank} ${card.card_name}，效期 ${card.valid_until}）`
      );
      continue;
    }
    const stale = isStale(card.verified_at, today);
    if (stale) {
      staleCount += 1;
      console.warn(
        `[STALE >14d] card ${card.card_id} 查核日 ${card.verified_at} 已逾 ${STALE_DAYS} 天`
      );
    }
    auditedCards.push({ ...card, is_stale: stale });
  }

  // 4. Offers: exclude expired, static URL whitelist check, mark is_stale
  const auditedOffers = [];
  for (const offer of offers) {
    if (isExpired(offer.valid_until, today)) {
      expiredCount += 1;
      console.warn(
        `[ACTION REQUIRED] 通路連結 ${offer.offer_id}（${offer.platform} / ${offer.product_id}）效期 ${offer.valid_until} 已過期，已移除可點擊狀態，請主理人更新。`
      );
      continue;
    }

    const urlStr = String(offer.affiliate_url || '').trim();
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch {
      urlErrors.push(`offer ${offer.offer_id}: 無效網址格式 (${urlStr})`);
      continue;
    }

    if (parsed.protocol !== 'https:') {
      urlErrors.push(`offer ${offer.offer_id}: 僅允許 https:// (${urlStr})`);
      continue;
    }

    const host = parsed.hostname.toLowerCase();
    if (!isHostAllowed(host)) {
      urlErrors.push(
        `offer ${offer.offer_id}: 網域 ${host} 未列入靜態允許白名單（或為禁用縮網址）`
      );
      continue;
    }

    const stale = isStale(offer.verified_at, today);
    if (stale) {
      staleCount += 1;
      console.warn(
        `[STALE >14d] offer ${offer.offer_id} 查核日 ${offer.verified_at} 已逾 ${STALE_DAYS} 天`
      );
    }
    auditedOffers.push({ ...offer, is_stale: stale });
  }

  if (urlErrors.length > 0) {
    console.error(`[FAIL] 靜態網址白名單檢查失敗（${urlErrors.length} 項）：`);
    for (const e of urlErrors) console.error(`       - ${e}`);
    process.exit(1);
  }

  writeJson('products.json', auditedProducts);
  writeJson('offers.json', auditedOffers);
  writeJson('cards.json', auditedCards);
  writeJson('promos.json', auditedPromos);

  // Sync counts in meta.json if present
  const metaPath = path.join(DATA_DIR, 'meta.json');
  if (fs.existsSync(metaPath)) {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    meta.last_audited_at = new Date().toISOString();
    meta.counts = {
      products: auditedProducts.length,
      offers: auditedOffers.length,
      cards: auditedCards.length,
      promos: auditedPromos.length,
    };
    writeJson('meta.json', meta);
  }

  console.log(
    `[PASS] 效期與靜態網址稽核完成（移除過期 ${expiredCount} 筆，標記逾 14 天 ${staleCount} 筆，全程零自動點擊）。`
  );
}

main();
