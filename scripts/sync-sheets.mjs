#!/usr/bin/env node
/**
 * scripts/sync-sheets.mjs
 * Build-time Google Sheets public CSV/gviz sync -> ./data/*.json
 * STRICTLY reads only the 4 public tabs:
 *   products_public, offers_public, cards_public, promos_public
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');

const ALLOWED_TABS = Object.freeze({
  products: 'products_public',
  offers: 'offers_public',
  cards: 'cards_public',
  promos: 'promos_public',
});

const COUPANG_FIXED_NOTE = '即時價格與優惠適用條件以酷澎商品頁為準';
const STALE_DAYS = 14;

function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env) || process.env[key] === '') {
      process.env[key] = val;
    }
  }
}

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

function normalizeDateStr(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!m) return s;
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

function isIsoDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function isExpired(validUntil, today) {
  const d = normalizeDateStr(validUntil);
  if (!d || !isIsoDate(d)) return false;
  return d < today;
}

function isStale(verifiedAt, today) {
  const d = normalizeDateStr(verifiedAt);
  if (!d || !isIsoDate(d)) return false;
  const msA = Date.parse(`${d}T00:00:00Z`);
  const msB = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(msA) || Number.isNaN(msB)) return false;
  const diffDays = Math.floor((msB - msA) / (1000 * 60 * 60 * 24));
  return diffDays > STALE_DAYS;
}

function parseCsv(csvText) {
  const text = csvText.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function rowsToObjects(rows) {
  if (!rows.length) return [];
  const headers = rows[0].map((h) => String(h || '').trim().toLowerCase());
  const objects = [];
  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    if (!r || r.every((cell) => String(cell || '').trim() === '')) continue;
    const obj = {};
    for (let j = 0; j < headers.length; j += 1) {
      const key = headers[j];
      if (!key) continue;
      obj[key] = String(r[j] ?? '').trim();
    }
    objects.push(obj);
  }
  return objects;
}

function parseNumberOrText(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const cleaned = s.replace(/,/g, '').replace(/\s+/g, '');
  if (/^\d+(?:\.\d+)?$/.test(cleaned)) {
    return Number(cleaned);
  }
  return s;
}

function parseDealbreakers(raw) {
  const s = String(raw || '').trim();
  if (!s) return [];
  let parts;
  if (s.includes('|')) {
    parts = s.split('|');
  } else if (/\r?\n/.test(s)) {
    parts = s.split(/\r?\n/);
  } else if (/[；;]/.test(s)) {
    parts = s.split(/[；;]/);
  } else if (/\d+\.\s*/.test(s)) {
    parts = s.split(/(?=\d+\.\s*)/);
  } else {
    parts = [s];
  }
  return parts
    .map((item) =>
      item
        .trim()
        .replace(/^(?:\d+[.、)）]|[①②③④⑤])\s*/, '')
        .trim()
    )
    .filter(Boolean);
}

function parseAliases(raw) {
  const s = String(raw || '').trim();
  if (!s) return [];
  return s
    .split(/[,，、|;；]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseRatePercent(raw) {
  const label = String(raw || '').trim();
  if (!label) return { label: '0%', num: 0 };
  const pctMatch = label.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch) {
    return {
      label,
      num: Number((Number(pctMatch[1]) / 100).toFixed(6)),
    };
  }
  const plainNum = label.replace(/,/g, '');
  if (/^\d+(?:\.\d+)?$/.test(plainNum)) {
    const val = Number(plainNum);
    return {
      label,
      num: val > 1 ? Number((val / 100).toFixed(6)) : val,
    };
  }
  return { label, num: 0 };
}

function isCoupangPlatform(platform) {
  return /酷澎|coupang/i.test(String(platform || ''));
}

function resolveImagePath(productId, imageFile) {
  const custom = String(imageFile || '').trim();
  if (custom) {
    if (custom.startsWith('./images/products/')) return custom;
    const base = path.basename(custom);
    return `./images/products/${base}`;
  }
  return `./images/products/${productId}.webp`;
}

async function fetchPublicSheetCsv(sheetId, tabName) {
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
    sheetId
  )}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tabName)}`;

  let body;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'CHABIAO-Sync/2.1',
      },
    });
    if (!res.ok) {
      throw new Error(`無法抓取分頁 ${tabName}（HTTP ${res.status}）`);
    }
    body = await res.text();
  } catch (err) {
    // Fallback to system curl (uses macOS SecureTransport/Keychain when Node lacks local CA)
    body = execFileSync(
      'curl',
      ['-fsSL', '-A', 'CHABIAO-Sync/2.1', url],
      { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }
    );
  }

  if (/^\s*<!doctype\s+html/i.test(body) || /^\s*<html/i.test(body)) {
    throw new Error(
      `分頁 ${tabName} 回傳了 HTML 頁面而非 CSV，請確認 Google Sheet 已設為「知道連結的任何人皆可檢視」且分頁名稱正確。`
    );
  }
  return rowsToObjects(parseCsv(body));
}

async function main() {
  loadDotEnv();

  const sheetId = String(process.env.GOOGLE_SHEET_ID || '').trim();
  if (!sheetId) {
    console.error('[ERROR] 缺少環境變數 GOOGLE_SHEET_ID。');
    console.error(
      '        請複製 .env.example 為 .env 並填入真實的 GOOGLE_SHEET_ID 後再執行 npm run sync。'
    );
    process.exit(1);
  }

  const coupangMediaRegistered =
    String(process.env.COUPANG_MEDIA_REGISTERED ?? 'true')
      .trim()
      .toLowerCase() === 'true';
  const ga4Id = String(process.env.GA4_MEASUREMENT_ID || '').trim();
  const wishlistWebhookUrl = String(
    process.env.WISHLIST_WEBHOOK_URL || ''
  ).trim();
  const today = getTaipeiToday();

  console.log(`[SYNC] 開始同步 Google Sheets 公開分頁（基準日：${today}）`);
  console.log(
    `[SYNC] COUPANG_MEDIA_REGISTERED = ${coupangMediaRegistered ? 'true' : 'false'}`
  );

  const [rawProducts, rawOffers, rawCards, rawPromos] = await Promise.all([
    fetchPublicSheetCsv(sheetId, ALLOWED_TABS.products),
    fetchPublicSheetCsv(sheetId, ALLOWED_TABS.offers),
    fetchPublicSheetCsv(sheetId, ALLOWED_TABS.cards),
    fetchPublicSheetCsv(sheetId, ALLOWED_TABS.promos),
  ]);

  // 1. products_public -> data/products.json
  const products = [];
  const liveProductIds = new Set();
  for (const row of rawProducts) {
    const status = String(row.status || '').toUpperCase();
    const productId = String(row.product_id || '').trim();
    if (status !== 'LIVE' || !productId) continue;

    liveProductIds.add(productId);
    const verifiedAt = normalizeDateStr(row.verified_at);
    const taxRefundParsed = parseNumberOrText(row.tax_refund_twd);

    products.push({
      product_id: productId,
      status: 'LIVE',
      category: row.category || '',
      brand: row.brand || '',
      name: row.name || '',
      model_code: row.model_code || '',
      msrp_twd: parseNumberOrText(row.msrp_twd),
      msrp_note: row.msrp_note || '',
      tax_refund_twd: taxRefundParsed === '' ? 0 : taxRefundParsed,
      tax_refund_rule: row.tax_refund_rule || '',
      key_spec: row.key_spec || '',
      dealbreakers: parseDealbreakers(row.dealbreakers),
      not_for: row.not_for || '',
      verified_at: verifiedAt,
      is_stale: isStale(verifiedAt, today),
      source_url: row.source_url || '',
      aliases: parseAliases(row.aliases),
      image_url: String(row.image_url || '').trim(),
      image: resolveImagePath(productId, row.image_file),
    });
  }

  // 2. offers_public -> data/offers.json
  const offers = [];
  let skippedPendingOffers = 0;
  let skippedCoupangOffers = 0;

  for (const row of rawOffers) {
    const status = String(row.status || '').toUpperCase();
    const verifiedFlag =
      String(row.is_direct_link_verified || '').toUpperCase() === 'TRUE';
    const affiliateUrl = String(row.affiliate_url || '').trim();
    const productId = String(row.product_id || '').trim();
    const validUntil = normalizeDateStr(row.valid_until);

    if (
      status !== 'LIVE' ||
      !verifiedFlag ||
      !affiliateUrl ||
      !affiliateUrl.startsWith('https://') ||
      affiliateUrl.includes('[') ||
      affiliateUrl.includes(']')
    ) {
      skippedPendingOffers += 1;
      continue;
    }

    if (!liveProductIds.has(productId)) {
      continue;
    }

    if (isExpired(validUntil, today)) {
      console.warn(
        `[EXPIRED] 略過過期通路報價 ${row.offer_id || productId}（效期 ${validUntil}）`
      );
      continue;
    }

    const platform = row.platform || '';
    let priceDisplayMode = row.price_display_mode || 'LIVE_CHECK';
    let priceNote = row.price_note || '';

    if (isCoupangPlatform(platform)) {
      if (!coupangMediaRegistered) {
        skippedCoupangOffers += 1;
        continue;
      }
      priceDisplayMode = 'LIVE_CHECK';
      priceNote = COUPANG_FIXED_NOTE;
    }

    const verifiedAt = normalizeDateStr(row.verified_at);
    offers.push({
      offer_id: row.offer_id || `${productId}-${offers.length + 1}`,
      product_id: productId,
      status: 'LIVE',
      platform,
      merchant_label: row.merchant_label || platform,
      price_display_mode: priceDisplayMode,
      price_note: priceNote,
      warranty_type: row.warranty_type || '',
      affiliate_url: affiliateUrl,
      is_direct_link_verified: true,
      valid_until: validUntil,
      verified_at: verifiedAt,
      is_stale: isStale(verifiedAt, today),
    });
  }

  // 3. cards_public -> data/cards.json
  const cards = [];
  for (const row of rawCards) {
    const status = String(row.status || '').toUpperCase();
    const cardId = String(row.card_id || '').trim();
    const validUntil = normalizeDateStr(row.valid_until);
    if (status !== 'LIVE' || !cardId) continue;
    if (isExpired(validUntil, today)) {
      console.warn(`[EXPIRED] 略過過期信用卡 ${cardId}（效期 ${validUntil}）`);
      continue;
    }

    const lump = parseRatePercent(row.lump_sum_rate);
    const inst = parseRatePercent(row.installment_rate);
    const verifiedAt = normalizeDateStr(row.verified_at);

    cards.push({
      card_id: cardId,
      status: 'LIVE',
      bank: row.bank || '',
      card_name: row.card_name || '',
      lump_sum_rate_label: lump.label,
      lump_sum_rate_num: lump.num,
      installment_rate_label: inst.label,
      installment_rate_num: inst.num,
      rule_summary: row.rule_summary || '',
      valid_until: validUntil,
      verified_at: verifiedAt,
      is_stale: isStale(verifiedAt, today),
      source_url: row.source_url || '',
    });
  }

  // 4. promos_public -> data/promos.json
  const promos = [];
  for (const row of rawPromos) {
    const status = String(row.status || '').toUpperCase();
    const promoId = String(row.promo_id || '').trim();
    const validUntil = normalizeDateStr(row.valid_until);
    if (status !== 'LIVE' || !promoId) continue;
    if (isExpired(validUntil, today)) {
      console.warn(`[EXPIRED] 略過過期優惠 ${promoId}（效期 ${validUntil}）`);
      continue;
    }

    const verifiedAt = normalizeDateStr(row.verified_at);
    promos.push({
      promo_id: promoId,
      status: 'LIVE',
      platform_or_org: row.platform_or_org || '',
      title: row.title || '',
      code_or_action: row.code_or_action || '',
      condition: row.condition || '',
      valid_until: validUntil,
      verified_at: verifiedAt,
      is_stale: isStale(verifiedAt, today),
      source_url: row.source_url || '',
    });
  }

  // 5. data/meta.json (strictly NO secrets or GOOGLE_SHEET_ID)
  const meta = {
    last_synced_at: new Date().toISOString(),
    synced_date_taipei: today,
    coupang_media_registered: coupangMediaRegistered,
    ga4_measurement_id: /^G-[A-Z0-9]+$/i.test(ga4Id) ? ga4Id : '',
    wishlist_webhook_url: /^https:\/\//i.test(wishlistWebhookUrl)
      ? wishlistWebhookUrl
      : '',
    counts: {
      products: products.length,
      offers: offers.length,
      cards: cards.length,
      promos: promos.length,
    },
  };

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(DATA_DIR, 'products.json'),
    `${JSON.stringify(products, null, 2)}\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(DATA_DIR, 'offers.json'),
    `${JSON.stringify(offers, null, 2)}\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(DATA_DIR, 'cards.json'),
    `${JSON.stringify(cards, null, 2)}\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(DATA_DIR, 'promos.json'),
    `${JSON.stringify(promos, null, 2)}\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(DATA_DIR, 'meta.json'),
    `${JSON.stringify(meta, null, 2)}\n`,
    'utf8'
  );

  console.log(`[SYNC] 完成！輸出統計：`);
  console.log(`       - products.json : ${products.length} 筆 LIVE 商品`);
  console.log(
    `       - offers.json   : ${offers.length} 筆已核對導購連結（略過未核對/待補 ${skippedPendingOffers} 筆${
      skippedCoupangOffers ? `，酷澎媒體未登錄略過 ${skippedCoupangOffers} 筆` : ''
    }）`
  );
  console.log(`       - cards.json    : ${cards.length} 張有效信用卡`);
  console.log(`       - promos.json   : ${promos.length} 筆有效補助與優惠`);
}

main().catch((err) => {
  console.error(`[ERROR] sync-sheets 失敗：${err.message}`);
  process.exit(1);
});
