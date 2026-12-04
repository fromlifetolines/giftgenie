# CHABIAO（買前查表）

面向台灣消費者的買前避坑查表、刷卡分期防虧精算與真實比價導購站。

## 開發與維運指令

1. 複製 `.env.example` 為 `.env` 並填入 `GOOGLE_SHEET_ID`。
2. 將真實商品實拍原圖放入 `raw-images/`（檔名對應 `{product_id}.jpg/.png/.webp`），執行：
   ```bash
   npm run images
   ```
3. 同步 Google Sheets 公開資料表至 `data/*.json`：
   ```bash
   npm run sync
   ```
4. 執行三道自動化防線檢核（真實圖片、合規熔斷、效期與靜態網址稽核）：
   ```bash
   npm run verify
   ```
