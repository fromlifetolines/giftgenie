#!/usr/bin/env node
/**
 * scripts/probe-affiliates-one.mjs
 * 唯讀探測腳本：僅發送 1 次 GET 請求至 Affiliates.One offers.json，
 * 印出帳號真實 Active 品牌數、欄位結構、deeplink 與 has_product_api 能力邊界。
 * 嚴禁印出或記錄任何 API 金鑰，亦不寫入任何公開網頁檔案。
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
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

function redactSecret(text, secret) {
  if (!secret) return String(text || '');
  return String(text || '').split(secret).join('[REDACTED]');
}

async function fetchOnce(url, apiKey) {
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'CHABIAO-API-Probe/1.0',
      },
    });
    const bodyText = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    return JSON.parse(bodyText);
  } catch (err) {
    // Fallback to curl if local Node TLS lacks system root CA
    if (/fetch failed|unable to get local issuer certificate/i.test(String(err.message))) {
      try {
        const out = execFileSync(
          'curl',
          ['-fsSL', '-H', 'Accept: application/json', '-A', 'CHABIAO-API-Probe/1.0', url],
          { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }
        );
        return JSON.parse(out);
      } catch (curlErr) {
        throw new Error(redactSecret(curlErr.message, apiKey));
      }
    }
    throw new Error(redactSecret(err.message, apiKey));
  }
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

function extractDeeplinkInfo(item) {
  const deeplinkKeys = Object.keys(item).filter((k) =>
    /deep|custom/i.test(k)
  );
  if (deeplinkKeys.length === 0) return '無明確 deeplink 欄位';
  return deeplinkKeys.map((k) => `${k}=${JSON.stringify(item[k])}`).join(', ');
}

async function main() {
  loadDotEnv();

  const apiKey = String(process.env.AFFILIATES_ONE_API_KEY || '').trim();
  if (!apiKey) {
    console.error('[ERROR] 未設定 AFFILIATES_ONE_API_KEY（請於 GitHub Actions Secrets 或本機 .env 設定）。');
    process.exit(1);
  }

  const endpoint = new URL('https://api.pub.affiliates.one/api/v2/affiliates/offers.json');
  endpoint.searchParams.set('api_key', apiKey);
  endpoint.searchParams.set('approval_statuses', 'Active');
  endpoint.searchParams.set('locale', 'zh-TW');
  endpoint.searchParams.set('currency', 'TWD');
  endpoint.searchParams.set('per_page', '100');

  console.log('[PROBE] 正在發送 1 次唯讀 GET 請求至 Affiliates.One offers.json...');
  const payload = await fetchOnce(endpoint.toString(), apiKey);

  const topLevelKeys =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? Object.keys(payload)
      : ['(root array)'];
  const offers = extractOfferArray(payload);

  console.log('\n=== 1. 總覽與原始 JSON 鍵名結構 ===');
  console.log(`Root 鍵名: ${JSON.stringify(topLevelKeys)}`);
  console.log(`回傳 Active 品牌總數: ${offers.length}`);

  const sampleCount = Math.min(5, offers.length);
  for (let i = 0; i < sampleCount; i += 1) {
    console.log(`前 ${i + 1} 筆鍵名: ${JSON.stringify(Object.keys(offers[i] || {}))}`);
  }

  console.log('\n=== 2. 所有 Active 品牌清單 (id / name / has_product_api / deeplink) ===');
  if (offers.length === 0) {
    console.log('(無 Active 品牌資料)');
  } else {
    offers.forEach((item, idx) => {
      const id = item.id ?? item.offer_id ?? '(無 id)';
      const name = item.name ?? item.offer_name ?? item.title ?? '(無 name)';
      const hasProductApi =
        'has_product_api' in item ? item.has_product_api : '(無此欄位)';
      const deeplinkInfo = extractDeeplinkInfo(item);
      console.log(
        `${String(idx + 1).padStart(2, '0')}. [${id}] ${name} | has_product_api=${JSON.stringify(
          hasProductApi
        )} | ${deeplinkInfo}`
      );
    });
  }

  const productApiBrands = offers.filter(
    (item) => item.has_product_api === 1 || item.has_product_api === '1'
  );

  console.log('\n=== 3. 支援商品 API (has_product_api === 1) 品牌統計 ===');
  console.log(`總計: ${productApiBrands.length} 家`);
  productApiBrands.forEach((item, idx) => {
    const id = item.id ?? item.offer_id ?? '(無 id)';
    const name = item.name ?? item.offer_name ?? item.title ?? '(無 name)';
    console.log(`  - ${idx + 1}. [${id}] ${name}`);
  });
}

main().catch((err) => {
  console.error(`[ERROR] 探測失敗：${err.message}`);
  process.exit(1);
});
