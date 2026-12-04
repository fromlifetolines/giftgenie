# CHABIAO（跨平台一秒比價導購與 SEO 引擎）

面向台灣消費者的極簡高轉換跨平台比價導購站，支援實體電商（蝦皮／酷澎／Affiliates.One）與旅遊票券／網卡（KKday／Klook／海外 eSIM）即時分流，並內建 Programmatic SEO 落地頁與自動合規檢查。

## 維運與部署

1. 於 [config/affiliate-routes.json](./config/affiliate-routes.json) 填入各平台合法推廣連結（未填入則前台自動顯示待開通狀態）。
2. 本機執行同步、SEO 生成與合規驗證：
   ```bash
   node scripts/sync-auto-feed.mjs && node scripts/build-seo-and-verify.mjs
   ```
3. 推送至 `main` 後由 GitHub Actions 自動建置並部署至 GitHub Pages。
