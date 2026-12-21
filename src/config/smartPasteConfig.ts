/**
 * 智慧貼上設定。內容由店家確認，不得自行新增品名或別名。
 * 商品以「系統品名包含的關鍵字」對應，執行時再從手抄單選項找出實際 productId。
 */
export interface ProductAliasGroup {
  /** 系統商品名稱需包含此字串（對到 0 個或多個商品時該組失效）。 */
  match: string;
  /** 客人可能的寫法（品名本身也要列入）。 */
  aliases: readonly string[];
}

export const PRODUCT_ALIAS_GROUPS: readonly ProductAliasGroup[] = [
  { match: '原味蘿蔔糕', aliases: ['原味蘿蔔糕'] },
  { match: '芋頭粿', aliases: ['芋頭粿', '芋頭糕', '芋頭口味'] },
  { match: '台式鹹蘿蔔糕', aliases: ['台式鹹蘿蔔糕', '鹹菜頭糕'] },
];

/** 店家在 LINE 官方帳號的顯示名稱（兩位接單者共用同一帳號）。比對時忽略大小寫與前後空白。 */
export const STORE_SENDER_NAMES: readonly string[] = ['阿J'];

/** 店家對外電話，解析時一律排除（只存數字）。 */
export const STORE_PHONES: readonly string[] = ['0933477226', '0968789607'];

/** 智慧貼上輸入上限（字元）。超過時不解析。 */
export const SMART_PASTE_MAX_LENGTH = 4000;
