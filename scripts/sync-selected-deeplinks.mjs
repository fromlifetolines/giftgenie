import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const HOT_TARGETS_PATH = path.join(ROOT_DIR, 'config', 'hot-search-targets.json');
const API_URL = 'https://api.pub.affiliates.one/api/v2/affiliates/deep_links/generate.json';

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function extractResults(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  return [];
}

async function main() {
  const apiKey = String(process.env.AFFILIATES_ONE_API_KEY || '').trim();
  const keyword = String(process.env.LINK_KEYWORD || '').trim();
  if (!apiKey) throw new Error('缺少 AFFILIATES_ONE_API_KEY。');
  if (!keyword) throw new Error('缺少 LINK_KEYWORD。');

  const allTargets = readJson(HOT_TARGETS_PATH);
  const targets = allTargets.filter((target) => target.keyword === keyword);
  if (targets.length === 0) throw new Error('設定檔中沒有此搜尋詞的通路目標。');

  const byOffer = new Map();
  for (const target of targets) {
    if (!byOffer.has(target.offer_id)) byOffer.set(target.offer_id, []);
    byOffer.get(target.offer_id).push(target);
  }
  if (byOffer.size > 2) {
    throw new Error('單次快速更新最多處理 2 個通路，符合每 10 分鐘 2 次 API 限流。');
  }

  const generated = [];
  for (const [offerId, group] of byOffer) {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        offer_id: offerId,
        data: group.map((target, index) => ({
          target_url: target.target_url,
          aff_uniq_id: `${target.subid_1 || offerId}_${target.subid_2 || index}`,
          subid_1: target.subid_1 || String(offerId),
          subid_2: target.subid_2 || keyword,
        })),
      }),
    });

    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error(`Affiliates.One 回傳無法解析的內容（HTTP ${response.status}）。`);
    }
    if (!response.ok) throw new Error(`Affiliates.One 請求失敗（HTTP ${response.status}）。`);

    const rows = extractResults(payload);
    const links = group.map((target, index) => {
      const url = String(rows[index]?.deeplink_url || rows[index]?.deep_link || rows[index]?.url || '').trim();
      if (!url.startsWith('https://')) {
        throw new Error(`通路 ${target.store_name} 未產生有效的 HTTPS 追蹤連結。`);
      }
      return {
        offer_id: target.offer_id,
        store_name: target.store_name,
        keyword: target.keyword,
        deeplink_url: url,
      };
    });
    generated.push(...links);
    console.log(`[LINK] ${group[0].store_name}：已驗證 ${links.length} 個「${keyword}」搜尋連結。`);
  }

  const linksPath = path.join(DATA_DIR, 'deeplinks.json');
  const statusPath = path.join(DATA_DIR, 'sync-status.json');
  const existingLinks = readJson(linksPath);
  const targetKeys = new Set(generated.map((item) => `${item.offer_id}:${item.keyword}`));
  const merged = existingLinks.filter(
    (item) => !targetKeys.has(`${item.offer_id}:${item.keyword}`)
  );
  merged.push(...generated);

  const syncStatus = readJson(statusPath);
  syncStatus.deeplinks_count = merged.length;
  syncStatus.last_deeplinks_run_at = new Date().toISOString();
  fs.writeFileSync(linksPath, `${JSON.stringify(merged, null, 2)}\n`);
  fs.writeFileSync(statusPath, `${JSON.stringify(syncStatus, null, 2)}\n`);
  console.log(`[LINK] 完成「${keyword}」搜尋入口更新，共 ${merged.length} 個已驗證追蹤連結。`);
}

main().catch((error) => {
  console.error(`[LINK ERROR] ${error.message}`);
  process.exitCode = 1;
});
