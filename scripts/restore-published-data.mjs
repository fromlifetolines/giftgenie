import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const PUBLISHED_DATA_URL = 'https://fromlifetolines.github.io/giftgenie/data';
const JSON_FILES = ['catalog.json', 'offers.json', 'deeplinks.json', 'sync-status.json'];

async function main() {
  const restored = new Map();

  for (const fileName of JSON_FILES) {
    const url = new URL(`${fileName}?_=${Date.now()}`, `${PUBLISHED_DATA_URL}/`);
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`無法讀取已部署快取 ${fileName}（HTTP ${response.status}）`);
    }
    restored.set(fileName, await response.json());
  }

  const catalog = restored.get('catalog.json');
  const offers = restored.get('offers.json');
  const deeplinks = restored.get('deeplinks.json');
  const syncStatus = restored.get('sync-status.json');

  if (!Array.isArray(catalog) || catalog.length === 0) {
    throw new Error('已部署商品目錄為空，停止程式部署以保護線上商品資料。');
  }
  if (!Array.isArray(offers) || !Array.isArray(deeplinks)) {
    throw new Error('已部署通路資料格式無效，停止程式部署。');
  }
  if (
    !syncStatus ||
    typeof syncStatus !== 'object' ||
    syncStatus.status !== 'ok' ||
    Number(syncStatus.total_products) !== catalog.length
  ) {
    throw new Error('已部署同步狀態與商品目錄不一致，停止程式部署。');
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  for (const [fileName, value] of restored) {
    fs.writeFileSync(path.join(DATA_DIR, fileName), `${JSON.stringify(value, null, 2)}\n`);
  }

  console.log(
    `[CACHE] 沿用已部署快取：${catalog.length} 項商品、${offers.length} 個通路、${deeplinks.length} 個搜尋入口；未呼叫 Affiliates.One API。`
  );
}

main().catch((error) => {
  console.error(`[CACHE ERROR] ${error.message}`);
  process.exitCode = 1;
});
