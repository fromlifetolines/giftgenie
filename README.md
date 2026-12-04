# CHABIAO（Affiliates.One 真實商品比價與零貼字深連結導購站）

面向台灣消費者的跨平台真實商品比價站，透過 Affiliates.One 官方 API v2.0 智慧限流同步 5 大品牌真實商品庫（蝦皮商城、KKday、樂天市場、Pinkoi、JOYTEL）與熱門搜尋頁深連結，支援同 SKU 跨通路比價與零複製貼上直達。

## 同步與驗證指令

- 快速同步（`3205` 蝦皮 + `1809` KKday，嚴守 2 次請求）：
  ```bash
  npm run sync
  ```
- 完整同步（每 2 次請求自動休眠 610 秒，含 5 品牌商品、21 通路與批次深連結）：
  ```bash
  npm run sync:full
  ```
- 合規掃描與 Sitemap 重建：
  ```bash
  npm run verify
  ```
