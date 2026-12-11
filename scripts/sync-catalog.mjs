#!/usr/bin/env node
/**
 * scripts/sync-catalog.mjs (CHABIAO v3.2)
 * Affiliates.One v2.0 智慧限流同步管線：
 *   - 限流鐵律：每 10 分鐘最多 2 次 API 請求（full 模式每 2 次休眠 610 秒）
 *   - 失敗絕不自動重試
 *   - 日誌零洩漏：嚴禁印出 API Key 或任何完整 tracking_url / deeplink_url
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const HOT_TARGETS_PATH = path.join(ROOT_DIR, 'config', 'hot-search-targets.json');

const RATE_LIMIT_SLEEP_MS = 610 * 1000;

const PRODUCT_STORES = [
  { offer_id: 3205, store_name: '蝦皮商城' },
  { offer_id: 1809, store_name: 'KKday 旅遊' },
  { offer_id: 2170, store_name: '樂天市場' },
  { offer_id: 3506, store_name: 'Pinkoi' },
  { offer_id: 5884, store_name: 'JOYTEL 網卡' },
];

const FAST_OFFER_IDS = [3205, 1809];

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

function sanitizeLog(text, apiKey) {
  let out = String(text || '');
  if (apiKey) out = out.split(apiKey).join('[REDACTED]');
  out = out.replace(/https?:\/\/[^\s"'<>]+/gi, (match) => {
    try {
      return `https://${new URL(match).hostname}/[REDACTED]`;
    } catch {
      return '[URL_REDACTED]';
    }
  });
  return out;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readJsonSafe(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function isPromotion(value) {
  return value === true || value === 1 || ['1', 'true', 'yes'].includes(String(value || '').trim().toLowerCase());
}

function extractImageUrl(raw) {
  const candidates = [
    raw.image_url,
    raw.picture_url,
    raw.thumbnail_url,
    raw.image,
  ];
  if (Array.isArray(raw.images)) {
    candidates.push(...raw.images);
  } else if (typeof raw.images === 'string') {
    candidates.push(raw.images);
  }
  for (const cand of candidates) {
    const val =
      cand && typeof cand === 'object'
        ? String(cand.url || cand.src || cand.image_url || '').trim()
        : String(cand || '').trim();
    if (val.startsWith('https://') && !/\.svg(?:\?|$)/i.test(val)) {
      return val;
    }
  }
  return '';
}

function extractPriceTwd(raw, offerId) {
  if (Number(offerId) === 6434) return null; // Coupang price lock
  const sale = raw?.prices?.sale?.TWD;
  const retail = raw?.prices?.retail?.TWD;
  const candidate = sale ?? retail ?? null;
  if (candidate === null || candidate === undefined || candidate === '') {
    return null;
  }
  const num = Number(String(candidate).replace(/,/g, ''));
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

function normalizeProduct(raw, offerId, storeName) {
  const id = String(raw.uniq_key || raw.client_id_value || raw.id || '').trim();
  const title = String(raw.title || raw.product_name || raw.name || '').trim();
  const trackingUrl = String(
    raw.tracking_url || raw.affiliate_url || raw.url || ''
  ).trim();

  if (!id || !title || !trackingUrl.startsWith('https://')) {
    return null;
  }

  return {
    id,
    offer_id: Number(offerId),
    store_name: storeName,
    title,
    brand: String(raw.brand || raw.brand_name || '').trim(),
    categories: [raw.category_1, raw.category_2, raw.category_3]
      .filter(Boolean)
      .map((c) => String(c).trim()),
    sku: String(raw.universal_id_value || '').trim(),
    price_twd: extractPriceTwd(raw, offerId),
    is_promotion: isPromotion(raw.is_promotion),
    promo_start_at: String(raw.promo_start_at || '').trim(),
    promo_end_at: String(raw.promo_end_at || '').trim(),
    inventory_status: String(raw.inventory_status || '').trim(),
    tracking_url: trackingUrl,
    image_url: extractImageUrl(raw),
    has_cross_store_match: false,
  };
}

function extractArrayFromPayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['data', 'products', 'offers', 'results', 'items']) {
    if (Array.isArray(payload[key])) return payload[key];
    if (payload[key] && typeof payload[key] === 'object' && Array.isArray(payload[key].data)) {
      return payload[key].data;
    }
  }
  return [];
}

function markCrossStoreMatches(catalog) {
  const storesBySku = new Map();
  for (const item of catalog) {
    if (!item.sku) continue;
    if (!storesBySku.has(item.sku)) {
      storesBySku.set(item.sku, new Set());
    }
    storesBySku.get(item.sku).add(item.offer_id);
  }
  for (const item of catalog) {
    item.has_cross_store_match = Boolean(
      item.sku && storesBySku.get(item.sku)?.size >= 2
    );
  }
}

function buildRateLimitedFetcher(apiKey) {
  let requestsSent = 0;

  return async function apiRequest(url, options = {}) {
    if (requestsSent > 0 && requestsSent % 2 === 0) {
      console.log(
        `[RATE-LIMIT] 已發送 ${requestsSent} 次請求，依每 10 分鐘 2 次限流規定休眠 610 秒...`
      );
      await sleep(RATE_LIMIT_SLEEP_MS);
    }

    requestsSent += 1;
    const res = await fetch(url, {
      ...options,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'CHABIAO-Sync/3.2',
        ...(options.headers || {}),
      },
    });

    const rawText = await res.text();
    let json = null;
    try {
      json = JSON.parse(rawText);
    } catch {
      json = null;
    }

    if (!res.ok) {
      const msg = sanitizeLog(
        json?.message || json?.error || rawText.slice(0, 200),
        apiKey
      );
      throw new Error(`HTTP ${res.status}: ${msg}`);
    }
    return { status: res.status, json };
  };
}

async function fetchStoreProducts(apiRequest, apiKey, store) {
  const endpoint = new URL('https://api.pub.affiliates.one/api/v2/affiliates/products.json');
  endpoint.searchParams.set('api_key', apiKey);
  endpoint.searchParams.set('offer_id', String(store.offer_id));
  endpoint.searchParams.set('per_page', '500');
  endpoint.searchParams.set('currency', 'TWD');

  console.log(
    `[SYNC] 拉取商品列表：offer_id=${store.offer_id} (${store.store_name})...`
  );
  const { status, json } = await apiRequest(endpoint.toString(), { method: 'GET' });
  const rawList = extractArrayFromPayload(json);
  const rejected = { missing_id: 0, missing_title: 0, missing_https_tracking_url: 0 };
  const normalized = [];
  for (const raw of rawList) {
    const id = String(raw?.uniq_key || raw?.client_id_value || raw?.id || '').trim();
    const title = String(raw?.title || raw?.product_name || raw?.name || '').trim();
    const trackingUrl = String(
      raw?.tracking_url || raw?.affiliate_url || raw?.url || ''
    ).trim();

    if (!id) rejected.missing_id += 1;
    if (!title) rejected.missing_title += 1;
    if (!trackingUrl.startsWith('https://')) rejected.missing_https_tracking_url += 1;
    if (!id || !title || !trackingUrl.startsWith('https://')) continue;

    const product = normalizeProduct(raw, store.offer_id, store.store_name);
    if (product) normalized.push(product);
  }

  console.log(
    `[SYNC] offer_id=${store.offer_id} (${store.store_name}) -> HTTP ${status}, API 回傳 ${rawList.length} 筆，格式有效 ${normalized.length} 筆`
  );
  if (rawList[0] && typeof rawList[0] === 'object') {
    console.log(`[DIAG] offer_id=${store.offer_id} 首筆欄位名稱：${Object.keys(rawList[0]).join(', ')}`);
  } else if (rawList.length === 0) {
    console.log(`[DIAG] offer_id=${store.offer_id} 回應根欄位：${Object.keys(json || {}).join(', ') || '(無)'}`);
  }
  console.log(
    `[DIAG] offer_id=${store.offer_id} 未納入筆數：缺商品 ID ${rejected.missing_id}、缺名稱 ${rejected.missing_title}、缺 HTTPS 商品連結 ${rejected.missing_https_tracking_url}`
  );
  if (normalized.length === 0) {
    console.warn(
      `[HINT] offer_id=${store.offer_id} 沒有可顯示商品；請依上方 API 回傳筆數、欄位名稱與未納入原因判斷是 API 無資料或欄位格式不符。`
    );
  }
  return normalized;
}

async function fetchActiveOffers(apiRequest, apiKey) {
  const endpoint = new URL('https://api.pub.affiliates.one/api/v2/affiliates/offers.json');
  endpoint.searchParams.set('api_key', apiKey);
  endpoint.searchParams.set('approval_statuses', 'Active');
  endpoint.searchParams.set('locale', 'zh-TW');
  endpoint.searchParams.set('currency', 'TWD');
  endpoint.searchParams.set('per_page', '100');

  console.log('[SYNC] 拉取 Active 品牌列表 (offers.json)...');
  const { status, json } = await apiRequest(endpoint.toString(), { method: 'GET' });
  const rawList = extractArrayFromPayload(json);

  // Strictly strip commission_range & force Coupang (id=6434) brand_image_url=""
  const cleaned = rawList
    .filter((o) => o && typeof o === 'object')
    .map((o) => {
      const id = Number(o.id ?? o.offer_id ?? 0);
      const isCoupang = id === 6434 || /酷澎|coupang/i.test(String(o.name || ''));
      const trackingUrl = String(o.tracking_url || o.default_tracking_url || '').trim();
      return {
        id,
        name: String(o.name || o.offer_name || '').trim(),
        category: String(o.category || o.categories?.[0] || '').trim(),
        has_product_api: Number(o.has_product_api) === 1 ? 1 : 0,
        brand_image_url: isCoupang
          ? ''
          : String(o.brand_image_url || o.logo_url || '').trim(),
        tracking_url: trackingUrl.startsWith('https://') ? trackingUrl : '',
        is_coupang: isCoupang,
      };
    })
    .filter((o) => o.id > 0 && o.name);

  console.log(`[SYNC] offers.json -> HTTP ${status}, Active 品牌 ${cleaned.length} 家`);
  return cleaned;
}

async function generateBatchDeepLinks(apiRequest, apiKey, targets) {
  const byOffer = new Map();
  for (const t of targets) {
    if (!byOffer.has(t.offer_id)) byOffer.set(t.offer_id, []);
    byOffer.get(t.offer_id).push(t);
  }

  const results = [];
  for (const [offerId, group] of byOffer.entries()) {
    for (let i = 0; i < group.length; i += 50) {
      const chunk = group.slice(i, i + 50);
      console.log(
        `[SYNC] 批次轉換搜尋頁深連結：offer_id=${offerId} (${chunk.length} 筆)...`
      );
      const { status, json } = await apiRequest(
        'https://api.pub.affiliates.one/api/v2/affiliates/deep_links/generate.json',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            api_key: apiKey,
            offer_id: offerId,
            data: chunk.map((t, idx) => ({
              target_url: t.target_url,
              aff_uniq_id: `${t.subid_1 || offerId}_${t.subid_2 || idx}`,
              subid_1: t.subid_1 || String(offerId),
              subid_2: t.subid_2 || t.keyword,
            })),
          }),
        }
      );

      const resItems = extractArrayFromPayload(json);
      let okCount = 0;
      chunk.forEach((target, idx) => {
        const entry = resItems[idx] || {};
        const dl = String(
          entry.deeplink_url || entry.deep_link || entry.url || ''
        ).trim();
        if (dl.startsWith('https://')) {
          okCount += 1;
          results.push({
            offer_id: offerId,
            store_name: target.store_name,
            keyword: target.keyword,
            deeplink_url: dl,
          });
        }
      });
      console.log(
        `[SYNC] deep_links/generate.json (offer_id=${offerId}) -> HTTP ${status}, 成功 ${okCount}/${chunk.length} 筆`
      );
    }
  }
  return results;
}

async function main() {
  loadDotEnv();
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const mode =
    String(process.env.SYNC_MODE || 'fast').trim().toLowerCase() === 'full'
      ? 'full'
      : 'fast';
  const apiKey = String(process.env.AFFILIATES_ONE_API_KEY || '').trim();
  const ga4Id = String(process.env.GA4_MEASUREMENT_ID || '').trim();

  const catalogPath = path.join(DATA_DIR, 'catalog.json');
  const offersPath = path.join(DATA_DIR, 'offers.json');
  const deeplinksPath = path.join(DATA_DIR, 'deeplinks.json');
  const statusPath = path.join(DATA_DIR, 'sync-status.json');

  const existingCatalog = readJsonSafe(catalogPath, []);
  const existingOffers = readJsonSafe(offersPath, []);
  const existingDeeplinks = readJsonSafe(deeplinksPath, []);

  if (!apiKey) {
    console.warn(
      '[WARN] 未設定 AFFILIATES_ONE_API_KEY，保留既有快取資料並略過遠端 API 呼叫。'
    );
    if (!fs.existsSync(catalogPath)) writeJson(catalogPath, []);
    if (!fs.existsSync(offersPath)) writeJson(offersPath, []);
    if (!fs.existsSync(deeplinksPath)) writeJson(deeplinksPath, []);
    writeJson(statusPath, {
      last_run_at: new Date().toISOString(),
      mode,
      status: 'NO_API_KEY',
      total_products: existingCatalog.length,
      counts_by_offer: {},
      offers_count: existingOffers.length,
      deeplinks_count: existingDeeplinks.length,
      ga4_measurement_id: /^G-[A-Z0-9]+$/i.test(ga4Id) ? ga4Id : '',
    });
    return;
  }

  console.log(`[SYNC] 啟動 Affiliates.One 同步管線 (SYNC_MODE=${mode})...`);
  const apiRequest = buildRateLimitedFetcher(apiKey);

  try {
    const targetStores =
      mode === 'fast'
        ? PRODUCT_STORES.filter((s) => FAST_OFFER_IDS.includes(s.offer_id))
        : PRODUCT_STORES;

    const syncedOfferIds = new Set(targetStores.map((s) => s.offer_id));
    const fetchedProducts = [];

    for (const store of targetStores) {
      const items = await fetchStoreProducts(apiRequest, apiKey, store);
      fetchedProducts.push(...items);
    }

    // Merge with cached products from other stores
    const preserved = Array.isArray(existingCatalog)
      ? existingCatalog.filter((item) => !syncedOfferIds.has(Number(item.offer_id)))
      : [];
    const mergedCatalog = [...fetchedProducts, ...preserved];
    markCrossStoreMatches(mergedCatalog);

    let nextOffers = existingOffers;
    let nextDeeplinks = existingDeeplinks;

    if (mode === 'full') {
      nextOffers = await fetchActiveOffers(apiRequest, apiKey);
      const hotTargets = readJsonSafe(HOT_TARGETS_PATH, []);
      if (Array.isArray(hotTargets) && hotTargets.length > 0) {
        nextDeeplinks = await generateBatchDeepLinks(apiRequest, apiKey, hotTargets);
      }
    }

    const countsByOffer = {};
    for (const item of mergedCatalog) {
      const key = String(item.offer_id);
      countsByOffer[key] = (countsByOffer[key] || 0) + 1;
    }

    writeJson(catalogPath, mergedCatalog);
    writeJson(offersPath, nextOffers);
    writeJson(deeplinksPath, nextDeeplinks);

    const statusPayload = {
      last_run_at: new Date().toISOString(),
      mode,
      status: mergedCatalog.length > 0 ? 'ok' : 'empty_alert',
      total_products: mergedCatalog.length,
      counts_by_offer: countsByOffer,
      offers_count: nextOffers.length,
      deeplinks_count: nextDeeplinks.length,
      ga4_measurement_id: /^G-[A-Z0-9]+$/i.test(ga4Id) ? ga4Id : '',
    };
    writeJson(statusPath, statusPayload);

    const catalogBytes = fs.statSync(catalogPath).size;
    console.log(
      `[WRITE] data/catalog.json (${catalogBytes} bytes, ${mergedCatalog.length} 筆) & data/sync-status.json (status=${statusPayload.status})`
    );

    if (mergedCatalog.length === 0) {
      console.error(
        '[ALERT] 已設定 AFFILIATES_ONE_API_KEY 但同步總商品數為 0，拒絕空站亮綠燈部署！'
      );
      process.exit(1);
    }

    console.log(
      `[SYNC] 同步完成！總商品 ${mergedCatalog.length} 筆、品牌 ${nextOffers.length} 家、深連結 ${nextDeeplinks.length} 筆。`
    );
  } catch (err) {
    const safeMsg = sanitizeLog(err.message, apiKey);
    console.error(`[ALERT] Affiliates.One API 同步失敗：${safeMsg}`);
    writeJson(statusPath, {
      last_run_at: new Date().toISOString(),
      mode,
      status: 'FAILED',
      error: safeMsg,
      total_products: existingCatalog.length,
      offers_count: existingOffers.length,
      deeplinks_count: existingDeeplinks.length,
      ga4_measurement_id: /^G-[A-Z0-9]+$/i.test(ga4Id) ? ga4Id : '',
    });
    process.exit(1);
  }
}

main();
