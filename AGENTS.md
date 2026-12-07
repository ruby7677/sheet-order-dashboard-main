# 融氏蘿蔔糕管理後台：專案指引

本倉庫為 Cloudflare Pages＋Workers 管理後台（正式站 `https://sheet-order-dashboard-main.pages.dev/`）。詳細架構、指令與服務清單集中維護於 [CLAUDE.md](CLAUDE.md)，避免重複維護；本檔僅保留 Antigravity 必讀的執行入口、驗證指令與邊界規則。

## 實際執行入口

| 範圍 | 路徑 | 重點 |
|---|---|---|
| 前端 Dashboard | `src/App.tsx`、`src/routes/adminRoutes.tsx`、`src/services/`、`src/components/` | React 18＋TypeScript＋Vite 7（react-swc）＋Tailwind CSS v4；API 統一經 `src/services/adminApi.ts` 走同源 `/api`。 |
| Pages 代理層 | `functions/api/` | 生產環境透過 service binding `env.ADMIN_API` 將 `/api` 轉發至 Workers API。 |
| Workers API | `sheet-order-api/src/`、`sheet-order-api/wrangler.jsonc` | Hono＋OpenAPI；使用 KV (`CACHE_KV`)、D1 (`CATALOG_DB`)、R2 (`PRODUCT_IMAGES`)。 |
| 傳統 PHP 端點 | `api/` | Google Sheets 整合用舊 PHP 端點；調整前先核對 `src/services/`。注意：後台 Worker 也會呼叫前台倉庫 `D:\xampp\htdocs\lopokao\api\`（如 `order_reconciliation.php`），那是另一份程式，兩邊不可混為同一份。 |

## 常用驗證指令

- 前端（根目錄 `package.json`）：`npm run type-check`、`npm run lint`、`npm run test:run`、`npm run build`。
- 發布檢查（根目錄）：`npm run test:release`、`npm run release:preflight`（部署前確認；勿未經要求執行 `release:production`）。
- Workers（須先 `cd sheet-order-api`）：`npm run deploy:check`、`npm run test:security`、`npm run test:security-next`、`npm run test:catalog`、`npm run test:product-images`、`npm run cf-typegen`。
- 本地開發埠：前端 `127.0.0.1:8080`（`vite.config.ts` 設 `strictPort: true`、`cors: false`，`/api` 代理至 `http://127.0.0.1:5714`）；本地 Workers 為 `5714`。

## 分派流程

使用者已明確且長期要求：凡符合下列門檻，主會話必須分派，視同使用者每次都已明確要求。主會話負責規劃、拆分、分派、閱讀摘要與最終簽核。

| 條件 | 角色 | Claude Code CLI | Antigravity CLI |
|---|---|---|---|
| 搜尋未知位置，或涉及超過 3 個檔案 | explorer | `explorer` 子代理（Haiku；找定義、列呼叫端等機械任務傳 `effort: low`） | 主會話自己做 |
| 修改程式碼（優先） | fixer-gemini | 經 Cospan（agy）呼叫 Gemini 改檔（見 [CLAUDE.md](CLAUDE.md)「分派流程」） | 主會話自己做 |
| 修改程式碼（備援：同時有兩件彼此獨立的修補，或 fixer-gemini 忙碌） | fixer-claude | `fixer` 子代理（Sonnet） | 主會話自己做 |
| 修補完成後 | checker | 經 Cospan（agy）交給 Gemini Neon 審查；Cospan／agy 無法使用時用 `checker` 子代理 | 主會話自己做 |

- 例外：單一檔案、已知位置、5 行內的修改，主會話自己處理；純指令文件修改不需分派。
- 沒有可分派對象時，主會話依同一標準流程自己完成每一步，不可省略審查步驟。

標準流程：
1. explorer：盤點相關程式碼，回傳只含結論的精簡摘要，每項附 `檔案:行號`。
2. fixer：重現問題 → 找第一個出錯位置 → 最小修補 → 重跑原始重現與一個回歸檢查，回報改動與理由（fixer-gemini 不能執行指令，這兩步由主會話做）。
3. checker：讀 `git diff`、核對所有呼叫端，附上驗證結果：前端改動跑 `npm run type-check`、`npm run lint` 與 vitest；`sheet-order-api/` 改動另跑對應的 `npm run test:*`。結論為「通過」或「有回歸風險」並附證據。
4. 主會話簽核：核對 checker 附的證據後才交付或提交；判定「有回歸風險」時不提交。推送 `main` 會觸發 Pages 自動部署，動到 Workers 時須先部署 Worker 再推送。

分派訊息須包含專案路徑、目標、可改的檔案範圍、已知線索（`檔案:行號`）、完成標準；被分派者看不到其他對話，訊息要能單獨看懂。被分派者只做被分派的部分，不再轉派、不提交或推送 git、不執行部署（`npm run deploy`、`release:production`）或寫入 Google Sheets 的指令；做不到或需要擴大範圍時停下回報主會話。

## 資料與安全邊界

- `.env`、`.env.*`（`.env.example` 除外）、`.dev.vars*`、`service-account-key*.json` 與私鑰檔皆含敏感資料，不得讀取其內容或提交入版控。
- `CLAUDE.local.md` 與 `.claude/settings.local.json` 屬本機覆蓋設定，已列於 `.gitignore`，不提交入版控。
- 單檔維持在 500 行以內；修改前先閱讀呼叫端與對應測試。
