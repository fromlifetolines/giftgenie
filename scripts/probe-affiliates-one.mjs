#!/usr/bin/env node
/**
 * scripts/probe-affiliates-one.mjs (v2.1 安全版)
 * 鐵律：
 *   1. 全程最多只發送 2 次 HTTP 請求，失敗時絕不自動重試（嚴守每 10 分鐘 2 次限流）。
 *   2. 日誌零洩漏：嚴禁印出 AFFILIATES_ONE_API_KEY 或任何完整 deeplink_url / 追蹤網址。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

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

function sanitizeText(text, apiKey) {
  let out = String(text || '');
  if (apiKey) out = out.split(apiKey).join('[REDACTED]');
  // Redact any full URLs in error messages, keeping only origin/host
  out = out.replace(/https?:\/\/[^\s"'<>]+/gi, (match) => {
    try {
      return `https://${new URL(match).hostname}/[REDACTED]`;
    } catch {
      return '[URL_REDACTED]';
    }
  });
  return out;
}

function extractOfferArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['offers', 'data', 'results', 'items', 'response']) {
    if (Array.isArray(payload[key])) return payload[key];
    if (payload[key] && typeof payload[key] === 'object' && Array.isArray(payload[key].data)) {
      return payload[key].data;
    }
  }
  return [];
}

function extractDeepLinkItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload.data)) return payload.data;
  if (payload.data && typeof payload.data === 'object') {
    if (Array.isArray(payload.data.data)) return payload.data.data;
    return [payload.data];
  }
  return [];
}

async function probeProductApiOffers(apiKey) {
  const endpoint = new URL('https://api.pub.affiliates.one/api/v2/affiliates/offers.json');
  endpoint.searchParams.set('api_key', apiKey);
  endpoint.searchParams.set('approval_statuses', 'Active');
  endpoint.searchParams.set('has_product_api', '1');
  endpoint.searchParams.set('locale', 'zh-TW');
  endpoint.searchParams.set('currency', 'TWD');
  endpoint.searchParams.set('per_page', '100');

  console.log('=== 請求 1：查詢支援商品 API 的 Active 品牌 (GET offers.json) ===');
  const res = await fetch(endpoint.toString(), {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'User-Agent': 'CHABIAO-API-Probe/2.1',
    },
  });

  console.log(`HTTP Status: ${res.status}`);
  const rawText = await res.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    json = null;
  }

  if (!res.ok) {
    const errMsg = sanitizeText(
      json?.message || json?.error || rawText.slice(0, 200),
      apiKey
    );
    console.log(`Error Summary: code=${json?.code ?? res.status}, message=${errMsg}`);
    return;
  }

  const offers = extractOfferArray(json);
  console.log(`回傳品牌總數: ${offers.length}`);
  offers.forEach((item, idx) => {
    const id = item.id ?? item.offer_id ?? '(無 id)';
    const name = item.name ?? item.offer_name ?? item.title ?? '(無 name)';
    console.log(`  ${idx + 1}. id=${id} | name=${name}`);
  });
}

async function probeDeepLinkGenerate(apiKey) {
  const endpoint = 'https://api.pub.affiliates.one/api/v2/affiliates/deep_links/generate.json';

  const bodyPayload = {
    api_key: apiKey,
    offer_id: 3205,
    data: [
      {
        target_url: `https://shopee.tw/search?keyword=${encodeURIComponent('除濕機')}`,
        aff_uniq_id: 'probe_dehumidifier',
        subid_1: 'chabiao_probe',
        subid_2: 'dehumidifier',
      },
      {
        target_url: `https://shopee.tw/search?keyword=${encodeURIComponent('衛生紙')}`,
        aff_uniq_id: 'probe_tissue',
        subid_1: 'chabiao_probe',
        subid_2: 'tissue',
      },
    ],
  };

  console.log('\n=== 請求 2：驗證搜尋頁目標深連結轉換 (POST deep_links/generate.json) ===');
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'CHABIAO-API-Probe/2.1',
    },
    body: JSON.stringify(bodyPayload),
  });

  console.log(`HTTP Status: ${res.status}`);
  const rawText = await res.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    json = null;
  }

  if (!res.ok) {
    const errMsg = sanitizeText(
      json?.message || json?.error || rawText.slice(0, 240),
      apiKey
    );
    console.log(`Error Summary: code=${json?.code ?? res.status}, message=${errMsg}`);
    return;
  }

  const rootKeys =
    json && typeof json === 'object' && !Array.isArray(json)
      ? Object.keys(json)
      : ['(root array)'];
  const items = extractDeepLinkItems(json);
  const itemKeys =
    items.length > 0 && items[0] && typeof items[0] === 'object'
      ? Object.keys(items[0])
      : [];

  console.log(`Root 鍵名: ${JSON.stringify(rootKeys)}`);
  console.log(`data[] 單筆鍵名: ${JSON.stringify(itemKeys)}`);

  let validCount = 0;
  items.forEach((entry, idx) => {
    const dl = entry?.deeplink_url ?? entry?.deep_link ?? entry?.url;
    const isValid = typeof dl === 'string' && dl.startsWith('https://');
    if (isValid) validCount += 1;
    let host = '(none)';
    if (isValid) {
      try {
        host = new URL(dl).hostname;
      } catch {
        host = '(invalid-url)';
      }
    }
    console.log(
      `  項目 ${idx + 1}: valid_https_deeplink=${isValid} | host=${host}`
    );
  });
  console.log(`成功筆數: ${validCount} / ${items.length}`);
}

async function main() {
  loadDotEnv();
  const apiKey = String(process.env.AFFILIATES_ONE_API_KEY || '').trim();
  if (!apiKey) {
    console.error('[ERROR] 未設定 AFFILIATES_ONE_API_KEY。');
    process.exit(1);
  }

  // 嚴格僅發送 2 次請求，絕不重試
  await probeProductApiOffers(apiKey);
  await probeDeepLinkGenerate(apiKey);
}

main().catch((err) => {
  console.error(`[ERROR] 探測中止：${sanitizeText(err.message, process.env.AFFILIATES_ONE_API_KEY)}`);
  process.exit(1);
});
