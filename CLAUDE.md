# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 專案概述

這是一個蘿蔔糕訂購系統的後台管理 Dashboard，具備訂單管理、客戶管理、統計分析等功能。系統採用前後端分離架構，前端使用 React + TypeScript + Vite + Tailwind CSS v4，後端以 Cloudflare Workers API 為主（搭配本倉庫 `api/` 傳統 PHP 端點與 Cloudflare KV／D1／R2 儲存層）。

## 提交與推送

- 本倉庫沒有長期推送授權；全域 `git-workflow` 的「完成即 commit 與 push」在此不適用，以本段為準（專案規則優先）。
- 任務完成並通過驗證後可在 `main` 提交，逐一 `git add` 本次改動的檔案，不用 `git add .`／`-A`。
- 推送 `main` 會觸發 Pages 自動部署；動到 Workers 須先部署 Worker 再推送。**推送前須使用者明確同意**。
- 驗證失敗或 checker 判定「有回歸風險」時不提交。
- 禁止 `--force`、`--no-verify`。

## 分派流程

門檻、角色與標準流程見 [AGENTS.md](AGENTS.md)「分派流程」；Cospan／agy 的呼叫方式、模型與權限、審查做法見全域規則 `agy-dispatch.md`（`E:\AIData\.claude\rules\`）。在 Claude Code CLI 中：explorer 為本機子代理；修改程式碼優先經 Cospan（agy）交給 `gemini-4-hydrogen-medium`（fixer-gemini），同時有兩件彼此獨立的修補或 Gemini 忙碌時改用 `fixer` 子代理；審查經 Cospan（agy）交給 `gemini-4-neon-high`，Cospan／agy 無法使用時才用 `checker` 子代理。

- 派工時 `cwd` 給本倉庫的絕對路徑（sandbox 只能讀這個倉庫的檔案）。
- checker 提示要附 `git diff`、`npm run type-check`、`npm run lint` 與 vitest 結果；vitest 因 react-swc 原生模組在本機會失敗，依全域規則用不含 react-swc 的暫存設定檔執行，測完刪除。
- 資料邊界：提示中的檔案清單另不得包含 `.dev.vars*`、`service-account-key*.json`。

## 架構設計

### 前端架構
- **技術棧**: React 18 + TypeScript + Vite 7 (`@vitejs/plugin-react-swc`) + Tailwind CSS v4 + shadcn/ui
- **狀態管理**: TanStack Query 用於伺服器狀態管理，React Context 用於認證狀態
- **路由**: React Router v6，主路由在 `src/App.tsx`，管理路由在 `src/routes/adminRoutes.tsx`
- **UI 組件**: shadcn/ui 組件庫，完整的 Radix UI 系統
- **圖表**: Recharts 用於數據可視化
- **錯誤處理**: ErrorBoundary 組件包裝整個應用

### 後端架構
- **現代 API**: Cloudflare Workers (`sheet-order-api/` 目錄) - 使用 Hono 框架 + OpenAPI
- **傳統 API**: PHP API (`api/` 目錄) - Google Sheets 整合
- **Cloudflare 儲存層**: KV (`CACHE_KV`)、D1 (`CATALOG_DB`)、R2 (`PRODUCT_IMAGES`)，配置於 `sheet-order-api/wrangler.jsonc`
- **API 路由**: 支援現代化 REST 端點和 PHP 兼容端點

### API 路由與代理架構
前端統一走同源 `/api`（`src/services/adminApi.ts` 的 `adminFetch` 強制 `credentials: 'same-origin'` 並拒絕外部 `://` URL；瀏覽器端沒有自動降級到 PHP API 的邏輯）：
1. **生產環境**: Cloudflare Pages Function `functions/api/[[path]].ts` 經 service binding (`env.ADMIN_API`) 轉發 `/api` 至 Workers API
2. **本地開發**: `vite.config.ts` 將 `/api` 代理至本地 Workers API (`http://127.0.0.1:5714`)

### 數據來源與整合
1. **Google Sheets**: 主要訂單與客戶名單資料來源
2. **Cloudflare D1 / R2**: 商品目錄資料庫 (`CATALOG_DB`) 與商品圖片儲存 (`PRODUCT_IMAGES`)
3. **Cloudflare KV**: Workers API 快取層 (`CACHE_KV`)
4. **前端快取**: TanStack Query 與服務層短時快取

### 電話號碼處理架構
- **標準化**: 移除所有非數字字符 (`/[^0-9]/g`)
- **比對邏輯**: 使用後九碼進行匹配，與 PHP API 保持一致
- **快取策略**: 以標準化後的電話號碼作為快取鍵

## 常用指令

### 開發環境（專案根目錄）
```powershell
# 啟動前端開發伺服器 (127.0.0.1:8080，strictPort)
npm run dev

# 啟動前端開發伺服器 (除錯模式)
npm run dev:debug
```

### 建置、測試與發布（專案根目錄）
```powershell
# 生產環境 / 開發環境建置與預覽
npm run build
npm run build:dev
npm run preview

# 型別檢查、ESLint 與 Vitest
npm run type-check
npm run lint
npm run lint:all
npm run test:run

# Cloudflare Pages 發布檢查與部署
npm run test:release
npm run release:preflight
npm run release:production
```

### Cloudflare Workers API（須在 `sheet-order-api/` 子目錄執行）
```powershell
cd sheet-order-api

# 本地開發 Workers (wrangler dev --local，埠 5714)
npm run dev

# 型別生成與部署前乾跑
npm run cf-typegen
npm run deploy:check

# 安全與商品測試
npm run test:security
npm run test:security-next
npm run test:catalog
npm run test:product-images

# 部署到 Cloudflare production
npm run deploy
```

## 核心服務架構

### API 服務層 (`src/services/`)
- `adminApi.ts` / `adminSession.ts`: 同源 `/api` 請求封裝 (`adminFetch`) 與管理員登入階段處理
- `orderService.ts` / `orderMutations.ts`: 訂單查詢、電話正規化與狀態／付款／品項變更
- `customerService.ts`: 客戶管理服務、電話標準化與客戶訂單歷史
- `manualOrderService.ts`: 手抄單建立與處理
- `settingsApi.ts` / `operationsPagination.ts`: 系統／到貨設定 API 與列表分頁工具

### 組件架構 (`src/components/`)
- **主頁面**: `src/pages/Index.tsx` - 雙模式界面（訂單/客戶管理）
- **側邊欄**: `ModernSidebar.tsx` - 模式切換和統計顯示
- **控制面板**: `CompactControlPanel.tsx` - 統合篩選器和操作按鈕
- **詳情組件**: `OrderDetail.tsx`, `CustomerDetail.tsx` - 詳細信息展示
- **快取清除**: 所有服務都提供 `clearCache()` 函數

### Workers API 架構 (`sheet-order-api/src/`)
- **框架**: Hono + chanfana (OpenAPI)
- **端點**: RESTful API + PHP 兼容端點
- **快取**: Cloudflare KV 快取服務
- **環境**: 生產和開發環境分離配置

## 環境配置

### 開發端口
- 前端開發服務器: `8080` (已配置在 package.json 和 vite.config.ts)
- Cloudflare Workers 本地: `5714` (已配置在 sheet-order-api/wrangler.jsonc)
- 測試替代端口: `8082` 或 `5714`

### 關鍵 API 端點
- **訂單**: `/api/orders` (Workers) 或 `/api/get_orders_from_sheet.php` (PHP)
- **客戶**: `/api/customers` (Workers) 或 `/api/get_customers_from_sheet.php` (PHP)  
- **客戶訂單**: `/api/customers/orders` (Workers) 或 `/api/get_customer_orders.php` (PHP)
- **訂單更新**: `/api/orders/status`, `/api/orders/payment`, `/api/orders/items`

### 跨域和代理配置
- `vite.config.ts` 綁定 `127.0.0.1:8080`（`strictPort: true`、`cors: false`、`allowedHosts: ['localhost', '127.0.0.1']`）
- 開發模式將 `/api` 直接代理至 `http://127.0.0.1:5714`（`changeOrigin: false`）

## 開發注意事項

### 程式碼風格
- 檔案大小限制: 單檔嚴格控制在 500 行以內
- TypeScript 嚴格模式啟用
- 主動將過大檔案拆分為邏輯清晰的小模組

### API 開發策略
- **統一入口**: 前端皆經 `src/services/adminApi.ts` 走同源 `/api`，不直連外部 Workers URL
- **服務分層**: 所有 API 呼叫透過 `src/services/` 對應 service 管理
- **快取策略**: 前端 TanStack Query／服務層快取 + Workers KV (`CACHE_KV`)

### 客戶訂單歷史
- **數據來源**: Google Sheets「客戶名單」工作表（非訂單表）
- **電話比對**: 使用後九碼標準化比對邏輯
- **API 端點**: Workers 提供 `/api/customers/orders`；PHP 相容端點為 `/api/get_customer_orders.php`（`src/services/` 目前未直接呼叫這兩者，改動前先確認呼叫端）
- **快取鍵**: 使用標準化電話號碼的後九碼

### 環境變數管理
- **Vite**: 環境變數前綴 `VITE_`
- **Workers**: 環境變數與綁定在 `sheet-order-api/wrangler.jsonc` 配置，支援生產／開發環境

### iframe 模式支援
- 主頁面支援 iframe 嵌入模式
- 透過 PostMessage API 進行父子窗口通信
- 簡化界面在 iframe 模式下隱藏不必要的導航元素

### 雙模式界面
- **訂單模式**: 訂單管理、篩選、統計、批量操作
- **客戶模式**: 客戶管理、統計、訂單歷史查詢
- 模式切換透過 `ModernSidebar` 組件控制

## TypeScript 配置

### 嚴格模式設定
- **TypeScript 配置**: 採用專案引用結構 (`tsconfig.json`, `tsconfig.app.json`, `tsconfig.node.json`)
- **嚴格檢查**: 啟用 `noImplicitAny`, `noUnusedParameters`, `noUnusedLocals`, `strictNullChecks`
- **路徑別名**: `@/*` 指向 `./src/*`
- **編譯選項**: 允許 JavaScript 檔案，跳過 lib 檢查以提升編譯速度

### Workers TypeScript 配置
- **獨立配置**: `sheet-order-api/tsconfig.json` 使用 Cloudflare Workers 類型
- **類型生成**: 使用 `wrangler types` 自動生成 Cloudflare Workers 類型定義

## Windows 開發環境

### 指令相容性
- **終端機**: 使用 PowerShell 相容語法
- **指令分隔**: 使用分號 (`;`) 分隔多個指令
- **避免**: 不使用 `curl` 指令，改用 fetch API 或其他方法
- **路徑處理**: 支援 Windows 路徑格式，URI 解碼錯誤處理

### 代理和 CORS 設定
- **開發代理**: `vite.config.ts` 在 `development` 模式直接將 `/api` 轉發至 `http://127.0.0.1:5714`（不做子路徑重寫）
- **跨域設定**: 本地 Vite 設為 `cors: false`，僅允許 `localhost` 與 `127.0.0.1`