// 共享區 CSV 預檢與正規化：對應 IMPLEMENTATION_PLAN.md 第 13 行。
// 要求 planStoreUpload 無 blockers 且 skipped === 0、每列恰好 6 欄、無控制字元、地址非空，
// 並去掉店名結尾「門市」（純兩字「門市」保留），以 toCsv() 輸出無 BOM／標題列／空行的標準 CRLF CSV；
// 不呼叫 toFinalRows()，保留原有路名。
import { parseCsv } from "./cvs-stores-data.js";
import { toCsv } from "./cvs-road-name.js";

export const SHARED_MIN_ROWS = 5000;
export const SHARED_MAX_ROWS = 20000;

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

function stripStoreSuffix(name) {
  const trimmed = name.trim();
  return trimmed !== "門市" && trimmed.endsWith("門市") ? trimmed.slice(0, -2) : trimmed;
}

export function prepareSharedCsv(csvText, plan, { minRows = SHARED_MIN_ROWS, maxRows = SHARED_MAX_ROWS } = {}) {
  const blockers = [...(plan?.blockers || [])];
  if (Number(plan?.skipped) > 0) {
    blockers.push(`有 ${plan.skipped} 列格式不合規，修正後才能存到共享區`);
  }

  const rows = plan?._parsed?.length === csvText.length && Array.isArray(plan._parsed.rows)
    ? plan._parsed.rows
    : parseCsv(csvText);
  const hasHeader = rows[0]?.[0] === "縣市" && !/^\d{6}$/.test(rows[0]?.[2] || "");
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const cleanRows = [];
  let badCols = 0;
  let badControl = 0;
  let emptyAddress = 0;

  for (const row of dataRows) {
    if (row.length !== 6) {
      badCols += 1;
      continue;
    }
    if (row.some((cell) => CONTROL_CHARS.test(cell))) {
      badControl += 1;
      continue;
    }
    const [city, district, code, road, name, address] = row;
    if (!address.trim()) {
      emptyAddress += 1;
      continue;
    }
    cleanRows.push([city, district, code, road, stripStoreSuffix(name), address]);
  }

  if (badCols > 0) blockers.push(`有 ${badCols} 列欄位數不是 6 欄（請檢查未加雙引號的逗號），無法存到共享區`);
  if (badControl > 0) blockers.push(`有 ${badControl} 列包含不允許的控制字元或換行，無法存到共享區`);
  if (emptyAddress > 0) blockers.push(`有 ${emptyAddress} 間門市缺少地址（兩站共享與本機匯入皆要求地址非空）`);
  if (cleanRows.length < minRows || cleanRows.length > maxRows) {
    blockers.push(`門市總數須介於 ${minRows.toLocaleString()} 至 ${maxRows.toLocaleString()} 筆之間（目前 ${cleanRows.length} 筆）`);
  }

  if (blockers.length > 0) {
    return { ok: false, csv: "", rows: cleanRows.length, blockers };
  }
  return { ok: true, csv: toCsv(cleanRows), rows: cleanRows.length, blockers: [] };
}

/** 讓管理員下載 CSV（存檔或之後再上傳） */
export function downloadCsv(csv, fileName) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: fileName });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
