#!/usr/bin/env node
/**
 * scripts/sync-affiliates.mjs
 * Affiliates.One 官方商品 API 同步預留腳本
 * 僅從環境變數讀取 AFFILIATES_ONE_API_KEY，嚴禁硬編碼或偽造資料。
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

async function main() {
  loadDotEnv();
  const apiKey = String(process.env.AFFILIATES_ONE_API_KEY || '').trim();

  if (!apiKey) {
    console.log(
      '[AFFILIATES] 未設定 AFFILIATES_ONE_API_KEY，略過 Affiliates.One API 同步（僅保留 Google Sheets 來源）。'
    );
    return;
  }

  // 預留官方 Affiliates.One Product / Offer API 介接點
  // 待取得官方核可端點與帳號參數後，依官方文件串接並輸出至 offers 審核流程
  console.log(
    '[AFFILIATES] 已偵測到 AFFILIATES_ONE_API_KEY，官方端點串接模組待主理人指定 merchant/campaign ID 後啟用。'
  );
}

main().catch((err) => {
  console.error(`[ERROR] sync-affiliates 失敗：${err.message}`);
  process.exit(1);
});
