#!/usr/bin/env node
/**
 * scripts/sync-auto-feed.mjs
 * 自動從 Affiliates.One 官方 API 拉取真實商品與實拍圖至 data/feed.json。
 * 若尚未設定 AFFILIATES_ONE_API_KEY，必須輸出合法空陣列 [] 並正常結束 (Exit 0)，
 * 嚴禁因缺金鑰而中斷部署。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');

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
    let val = trimmed
      .slice(eqIdx + 1)
      .trim()
      .replace(/^['"]|['"]$/g, '');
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

function isValidFeedItem(item) {
  if (!item || typeof item !== 'object') return false;
  const img = String(item.image_url || item.image || '').trim();
  const url = String(item.affiliate_url || item.url || '').trim();
  const title = String(item.title || item.name || '').trim();
  if (!title || !url.startsWith('https://') || !img.startsWith('https://')) {
    return false;
  }
  if (/\.svg(?:\?|$)/i.test(img)) return false;
  return true;
}

async function fetchAffiliatesOneFeed(apiKey, endpointUrl) {
  const res = await fetch(endpointUrl, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'X-API-Key': apiKey,
      Accept: 'application/json',
      'User-Agent': 'CHABIAO-AutoFeed/3.1',
    },
  });
  if (!res.ok) {
    throw new Error(`Affiliates.One API HTTP ${res.status}`);
  }
  const payload = await res.json();
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.products)
        ? payload.products
        : [];

  return list
    .filter(isValidFeedItem)
    .map((item, idx) => ({
      id: String(item.id || item.product_id || `feed-${idx + 1}`),
      title: String(item.title || item.name).trim(),
      brand: String(item.brand || item.merchant || '').trim(),
      category: String(item.category || '').trim(),
      platform: String(item.platform || item.merchant || '合作電商').trim(),
      price_note: /酷澎|coupang/i.test(String(item.platform || item.merchant || ''))
        ? '即時價格與 24H 火箭速配優惠以酷澎商品頁為準'
        : String(item.price_note || item.price_display || '以賣場即時頁面為準').trim(),
      image_url: String(item.image_url || item.image).trim(),
      affiliate_url: String(item.affiliate_url || item.url).trim(),
      keywords: Array.isArray(item.keywords) ? item.keywords : [],
    }));
}

async function main() {
  loadDotEnv();
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const apiKey = String(process.env.AFFILIATES_ONE_API_KEY || '').trim();
  const endpointUrl = String(process.env.AFFILIATES_ONE_FEED_URL || '').trim();
  const ga4Id = String(process.env.GA4_MEASUREMENT_ID || '').trim();
  const today = getTaipeiToday();

  let feed = [];
  if (!apiKey) {
    console.log(
      '[SYNC] 未設定 AFFILIATES_ONE_API_KEY，輸出合法空陣列 [] 至 data/feed.json（Exit 0）。'
    );
  } else if (!endpointUrl) {
    console.log(
      '[SYNC] 已偵測到 AFFILIATES_ONE_API_KEY，但未指定 AFFILIATES_ONE_FEED_URL；先輸出 [] 至 data/feed.json（Exit 0）。'
    );
  } else {
    try {
      feed = await fetchAffiliatesOneFeed(apiKey, endpointUrl);
      console.log(`[SYNC] 成功自 Affiliates.One 拉取 ${feed.length} 筆真實商品。`);
    } catch (err) {
      console.warn(
        `[WARN] Affiliates.One API 暫時無法取得（${err.message}），安全降級為 [] 以確保部署不中斷。`
      );
      feed = [];
    }
  }

  const meta = {
    last_synced_at: new Date().toISOString(),
    synced_date_taipei: today,
    ga4_measurement_id: /^G-[A-Z0-9]+$/i.test(ga4Id) ? ga4Id : '',
    feed_count: feed.length,
  };

  fs.writeFileSync(
    path.join(DATA_DIR, 'feed.json'),
    `${JSON.stringify(feed, null, 2)}\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(DATA_DIR, 'meta.json'),
    `${JSON.stringify(meta, null, 2)}\n`,
    'utf8'
  );
  console.log('[SYNC] data/feed.json 與 data/meta.json 已更新完成。');
}

main();
