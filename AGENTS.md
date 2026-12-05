# 融氏蘿蔔糕管理後台：專案指引

本倉庫為 Cloudflare Pages＋Workers 管理後台（正式站 `https://sheet-order-dashboard-main.pages.dev/`）。詳細架構、指令與服務清單集中維護於 [CLAUDE.md](CLAUDE.md)，避免重複維護；本檔僅保留 Antigravity 必讀的執行入口、驗證指令與邊界規則。

## 實際執行入口

| 範圍 | 路徑 | 重點 |
|---|---|---|
| 前端 Dashboard | `src/App.tsx`、`src/routes/adminRoutes.tsx`、`src/services/`、`src/components/` | React 18＋TypeScript＋Vite 7（react-swc）＋Tailwind CSS v4；API 統一經 `src/services/adminApi.ts` 走同源 `/api`。 |
| Pages 代理層 | `functions/api/` | 生產環境透過 service binding `env.ADMIN_API` 將 `/api` 轉發至 Workers API。 |
| Workers API | `sheet-order-api/src/`、`sheet-order-api/wrangler.jsonc` | Hono＋OpenAPI；使用 KV (`CACHE_KV`)、D1 (`CATALOG_DB`)、R2 (`PRODUCT_IMAGES`)。 |
| 傳統 PHP 端點 | `api/` | Google Sheets 整合用舊 PHP 端點；調整前先核對 `src/services/` 與本機 `D:\xampp\htdocs\lopokao\api\`。 |

## 常用驗證指令

- 前端（根目錄 `package.json`）：`npm run type-check`、`npm run lint`、`npm run test:run`、`npm run build`。
- 發布檢查（根目錄）：`npm run test:release`、`npm run release:preflight`（部署前確認；勿未經要求執行 `release:production`）。
- Workers（須先 `cd sheet-order-api`）：`npm run deploy:check`、`npm run test:security`、`npm run test:security-next`、`npm run test:catalog`、`npm run test:product-images`、`npm run cf-typegen`。
- 本地開發埠：前端 `127.0.0.1:8080`（`vite.config.ts` 設 `strictPort: true`、`cors: false`，`/api` 代理至 `http://127.0.0.1:5714`）；本地 Workers 為 `5714`。

## 資料與安全邊界

- `.env`、`.env.*`（`.env.example` 除外）、`.dev.vars*`、`service-account-key*.json` 與私鑰檔皆含敏感資料，不得讀取其內容或提交入版控。
- `CLAUDE.local.md` 與 `.claude/settings.local.json` 屬本機覆蓋設定，已列於 `.gitignore`，不提交入版控。
- 單檔維持在 500 行以內；修改前先閱讀呼叫端與對應測試。
