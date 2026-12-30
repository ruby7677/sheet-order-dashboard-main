# 融氏蘿蔔糕管理後台：專案指引

本倉庫為蘿蔔糕訂購系統的 Cloudflare Pages＋Workers 管理後台（正式站 `https://sheet-order-dashboard-main.pages.dev/`），具備訂單管理、客戶管理、統計分析等功能。本檔為專案單一事實來源（`CLAUDE.md` 以 `@AGENTS.md` 引入）。

## 實際執行入口與架構設計

| 範圍 | 路徑 | 重點 |
|---|---|---|
| 前端 Dashboard | `src/App.tsx`、`src/routes/adminRoutes.tsx`、`src/services/`、`src/components/` | React 18＋TypeScript＋Vite 7（`@vitejs/plugin-react-swc`）＋Tailwind CSS v4＋shadcn/ui（Radix UI）；React Context 管認證，ErrorBoundary 包裝應用。 |
| Pages 代理層 | `functions/api/[[path]].ts` | 生產環境透過 service binding `env.ADMIN_API` 將 `/api` 轉發至 Workers API。 |
| Workers API | `sheet-order-api/src/`、`sheet-order-api/wrangler.jsonc` | Hono＋chanfana（OpenAPI）；使用 KV（`CACHE_KV`）、D1（`CATALOG_DB`）、R2（`PRODUCT_IMAGES`）；支援現代化 REST 與 PHP 相容端點。 |
| PHP 相容路由 | `sheet-order-api/src/index.ts` | 舊 PHP 檔（`api/*.php`、`sheets_api_handler.php`）因無身分驗證已於 2026-12-30 移除，勿還原；`/api/*.php` 路徑現由 Worker 處理並驗證身分。注意：後台 Worker 會呼叫前台倉庫 `D:\xampp\htdocs\lopokao\api\`（如 `order_reconciliation.php`），那份仍在使用。 |

### API 路由、代理與資料流
- **同源 `/api` 統一入口**：前端皆經 `src/services/adminApi.ts` 的 `adminFetch`（強制 `credentials: 'same-origin'`，拒絕外部 `://` URL；瀏覽器端無自動降級 PHP 邏輯）。本地開發由 `vite.config.ts` 綁定 `127.0.0.1:8080`（`strictPort: true`、`cors: false`、`allowedHosts: ['localhost', '127.0.0.1']`），將 `/api` 直接代理至本地 Workers（`http://127.0.0.1:5714`，`changeOrigin: false`）。
- **數據來源與快取**：Google Sheets（訂單與客戶名單）、Cloudflare D1／R2（商品目錄與圖片）、Cloudflare KV（`CACHE_KV`）、前端服務層短時快取（服務皆提供 `clearCache()`）。
- **電話標準化**：移除非數字（`/[^0-9]/g`），以後九碼比對並作快取鍵（與 PHP 一致）。
- **關鍵端點與核心檔案**：
  - 端點：`/api/orders`（或 `api/get_orders_from_sheet.php`）、`/api/customers`（或 `api/get_customers_from_sheet.php`）、`/api/customers/orders`（或 `api/get_customer_orders.php`，讀 Google Sheets「客戶名單」工作表；`src/services/` 目前未直接呼叫，改動前先確認呼叫端）、`/api/orders/status`、`/api/orders/payment`、`/api/orders/items`。
  - 服務層（`src/services/`）：`adminApi.ts`／`adminSession.ts`、`orderService.ts`／`orderMutations.ts`、`customerService.ts`、`manualOrderService.ts`、`settingsApi.ts`／`operationsPagination.ts`。
  - 組件層（`src/components/`）：`src/pages/Index.tsx`（雙模式：訂單／客戶管理，支援 iframe 嵌入與 PostMessage 通信）、`ModernSidebar.tsx`、`CompactControlPanel.tsx`、`OrderDetail.tsx`、`CustomerDetail.tsx`。
- **TypeScript 配置**：專案引用結構（`tsconfig.json`、`tsconfig.app.json`、`tsconfig.node.json`），嚴格啟用 `noImplicitAny`、`noUnusedParameters`、`noUnusedLocals`、`strictNullChecks`，路徑別名 `@/*` → `./src/*`；Workers 端獨立於 `sheet-order-api/tsconfig.json`，用 `wrangler types` 生成型別。Vite 環境變數前綴 `VITE_`。

## 常用驗證與開發指令

- **前端（根目錄 `package.json`）**：`npm run dev`（`127.0.0.1:8080`）／`npm run dev:debug`、`npm run type-check`、`npm run lint`、`npm run lint:all`、`npm run test:run`、`npm run build`／`build:dev`／`preview`。
- **發布檢查（根目錄）**：`npm run test:release`、`npm run release:preflight`（部署前確認；勿未經要求執行 `release:production`）。
- **Workers（先 `cd sheet-order-api`）**：`npm run dev`（`wrangler dev --local`，port `5714`）、`npm run cf-typegen`、`npm run deploy:check`、`npm run test:security`、`npm run test:security-next`、`npm run test:catalog`、`npm run test:product-images`（勿未經要求執行 `npm run deploy`）。
- **本機 Vitest × SWC 繞過做法**：本機 `@swc/core`／`@vitejs/plugin-react-swc` 原生模組會因 `AppData\Local` DACL 觸發 `ERR_SWC_NATIVE_CACHE`（`tsc` 不受影響）。跑 vitest 時暫建不含 `react-swc` 外掛的設定檔（保留 alias、jsdom、setupFiles，加 `esbuild: { jsx: 'automatic' }`），以 `npx vitest run --config <暫存檔>` 執行，測完刪除。
- **Windows／PowerShell**：PowerShell 7 中後一步依賴前一步成功用 `&&`，彼此獨立才用 `;`；測試替代 port 用 `8082` 或 `5714`；不用 `curl`。

## 分派流程

使用者已明確且長期要求：凡符合下列門檻，主會話必須分派，視同使用者每次都已明確要求。主會話負責規劃、拆分、分派、閱讀摘要與最終簽核。

| 條件 | 角色 | Claude Code CLI | Antigravity CLI |
|---|---|---|---|
| 搜尋未知位置，或涉及超過 3 個檔案 | explorer | `explorer` 子代理（Haiku；機械任務傳 `effort: low`） | 主會話依同流程執行（只讀探查） |
| 修改程式碼（優先） | fixer-gemini | 經 Cospan（agy）呼叫 Gemini 改檔（見 [CLAUDE.md](CLAUDE.md)「分派流程」） | 主會話依同流程執行 |
| 修改程式碼（備援：同時有兩件獨立修補，或 fixer-gemini 忙碌） | fixer-claude | `fixer` 子代理（Sonnet） | 同上 |
| 修補完成後 | checker | 經 Cospan（agy）交給 Gemini 審查；不可用時改用 `checker` 子代理 | 主會話審查 diff 並核對驗證結果 |

- 例外：單一檔案、已知位置、5 行內的修改，主會話自己處理；純指令文件修改不需分派。
- 沒有可分派對象時，主會話依同一標準流程自己完成每一步，不可省略審查步驟。
- 子代理沿用全域 `~/.claude/agents/` 定義，禁止呼叫 Cospan／agy 或轉派其他代理。

標準流程：
1. explorer：盤點相關程式碼，回傳只含結論的精簡摘要，每項附 `檔案:行號`。
2. fixer：重現問題 → 找第一個出錯位置 → 最小修補 → 重跑原始重現與一個回歸檢查，回報改動與理由（fixer-gemini 不能執行指令，這兩步由主會話做）。
3. checker：讀 `git diff`、核對所有呼叫端，附上驗證結果：前端改動跑 `npm run type-check`、`npm run lint` 與 vitest；`sheet-order-api/` 改動另跑對應的 `npm run test:*`。結論為「通過」或「有回歸風險」並附證據。
4. 主會話簽核：核對 checker 附的證據後才交付或提交；判定「有回歸風險」時不提交。推送 `main` 會觸發 Pages 自動部署，動到 Workers 時須先部署 Worker 再推送。

分派訊息須包含專案路徑、目標、可改的檔案範圍、已知線索（`檔案:行號`）、完成標準；被分派者看不到其他對話，訊息要能單獨看懂。被分派者只做被分派的部分，不再轉派、不提交或推送 git、不執行部署（`npm run deploy`、`release:production`）或寫入 Google Sheets 的指令；做不到或需要擴大範圍時停下回報主會話。

## 資料與安全邊界

- **Cloudflare Workers 審查**：確認 CORS 僅允許白名單內的 Origin，Worker 綁定僅授予必要權限，回應與日誌不得洩漏 Secret；D1／SQL 查詢須以參數綁定外部輸入，不得直接拼接。
- `.env`、`.env.*`（`.env.example` 除外）、`.dev.vars*`、`service-account-key*.json` 與私鑰檔皆含敏感資料，不得讀取其內容或提交入版控。
- 正式試算表 ID 只存於正式 Worker 的 secret `GOOGLE_SHEET_ID`，不得寫回 `wrangler.jsonc` 或其他版控檔案；`wrangler.jsonc` 內的 `TEST_SHEET_ID` 為隔離測試表。
- `CLAUDE.local.md` 與 `.claude/settings.local.json` 屬本機覆蓋設定，已列於 `.gitignore`，不提交入版控。
- 單檔維持在 500 行以內；修改前先閱讀呼叫端與對應測試。
