# 專案開發指引

@AGENTS.md

在此專案工作時，遵循上行匯入的共用 `AGENTS.md`。架構設計、執行入口、驗證指令、SWC 測試做法與安全邊界集中維護於該檔案。

本檔僅保留給讀取 `CLAUDE.md` 的工具使用，避免重複維護專案事實。

## 提交與推送

- 本倉庫沒有長期推送授權；任務完成並通過驗證後可在 `main` 提交，逐一 `git add` 本次改動的檔案，不用 `git add .`／`-A`。
- 推送 `main` 會觸發 Pages 自動部署；動到 Workers 須先部署 Worker 再推送。**推送前須使用者明確同意**。
- 驗證失敗或 checker 判定「有回歸風險」時不提交。
- 禁止 `--force`、`--no-verify`。

## 分派流程

門檻、角色與標準流程見 [AGENTS.md](AGENTS.md)「分派流程」。本專案規定於 Claude Code CLI 中經 Cospan（agy）派給 Gemini：
- `explorer` 使用全域子代理；修改程式碼優先經 Cospan（agy）派給 `fixer-gemini`（雙件獨立修補或 Gemini 忙碌時改用全域 `fixer` 子代理）；審查優先經 Cospan（agy）派給 `checker`（Cospan／agy 無法使用時改用全域 `checker` 子代理）。
- 呼叫方式、角色對應模型、權限與成敗判斷統一見全域技能 `~/.claude/skills/agy-dispatch/SKILL.md`（不於此檔重複硬寫模型名）。
- 派工時 `cwd` 給本倉庫的絕對路徑（sandbox 只能讀這個倉庫的檔案）。
- checker 提示附 `git diff`、`npm run type-check`、`npm run lint` 與 vitest 結果（本機依 `AGENTS.md` 的 SWC 暫存設定檔執行，測完刪除）。
- 資料邊界：提示中的檔案清單不得包含 `.dev.vars*`、`service-account-key*.json`。
