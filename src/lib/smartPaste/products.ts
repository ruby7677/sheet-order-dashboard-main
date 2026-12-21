import { PRODUCT_ALIAS_GROUPS } from '@/config/smartPasteConfig';
import type { ManualProduct } from '@/services/manualOrderService';
import { maskNoiseNumbers, parseQuantityToken, QUANTITY_TOKEN, QUANTITY_UNIT } from './normalize';

export interface AliasEntry {
  alias: string;
  productId: string;
}

/** 依品名關鍵字把別名對到實際商品；對到 0 個或多個商品的組別略過並回報。 */
export function resolveAliases(products: readonly ManualProduct[]): { entries: AliasEntry[]; unresolved: string[] } {
  const entries: AliasEntry[] = [];
  const unresolved: string[] = [];
  const active = products.filter((product) => product.is_active !== false);
  for (const group of PRODUCT_ALIAS_GROUPS) {
    const matched = active.filter((product) => product.name.includes(group.match));
    if (matched.length !== 1) {
      unresolved.push(group.match);
      continue;
    }
    for (const alias of group.aliases) entries.push({ alias, productId: matched[0].id });
  }
  for (const product of active) {
    if (!entries.some((entry) => entry.alias === product.name)) entries.push({ alias: product.name, productId: product.id });
  }
  return { entries: entries.sort((a, b) => b.alias.length - a.alias.length), unresolved };
}

export interface ProductMention {
  productId: string;
  /** null 表示提到品項但沒有可用數量（例如「原味取消」）。 */
  quantity: number | null;
  source: string;
  /** 改單語句：只能當候選，並阻止該品項自動填入。 */
  uncertain: boolean;
  /** 否定語句：阻止該品項自動填入。 */
  negated: boolean;
}

export interface ProductScan {
  mentions: ProductMention[];
  /** 出現沒有品名的整筆取消（「這筆訂單取消」「不訂了」）。 */
  cancelAll: boolean;
  /** 對不到品名的數量片段；negated／uncertain 者不得自動填入。 */
  untargeted: Array<{ quantity: number; source: string; negated: boolean; uncertain: boolean }>;
}

const MODIFY = /(改成|改為|換成|再加|追加|多加|少一|減少|改一)/;
const NEGATE_BEFORE = /(不要|不用|取消)\s*$/;
const NEGATE_AFTER = /^[\s,，]*(不要了|不用了|不要|不用|取消)/;
const NEGATE_ANY = /(不要|不用|取消)/;
const AFTER_QTY = new RegExp(`^\\s*(?:蘿蔔糕|口味)?\\s*([x×*]\\s*)?${QUANTITY_TOKEN}\\s*(${QUANTITY_UNIT})?`);
const BEFORE_QTY = new RegExp(`${QUANTITY_TOKEN}\\s*${QUANTITY_UNIT}\\s*$`);
const EACH = new RegExp(`(?:都)?各\\s*${QUANTITY_TOKEN}\\s*${QUANTITY_UNIT}?`);
const LOOSE_QTY = new RegExp(`${QUANTITY_TOKEN}\\s*${QUANTITY_UNIT}`, 'g');

/** 逐句找出品項與數量。clauses 為已移除地址片段的句子。 */
export function scanProducts(clauses: string[], entries: AliasEntry[]): ProductScan {
  const mentions: ProductMention[] = [];
  const untargeted: ProductScan['untargeted'] = [];
  let cancelAll = false;
  // 先依句號、問號等斷句，「各N」與否定只作用在同一句。
  const sentences = clauses.flatMap((line) => line.split(/(?<=[。！!？?；;])/).map((part) => part.trim()).filter(Boolean));
  for (const clause of sentences) {
    let masked = maskNoiseNumbers(clause);
    const found: Array<{ productId: string; start: number; end: number }> = [];
    for (const { alias, productId } of entries) {
      for (let at = masked.indexOf(alias); at >= 0; at = masked.indexOf(alias, at + alias.length)) {
        found.push({ productId, start: at, end: at + alias.length });
        masked = masked.slice(0, at) + '\u0000'.repeat(alias.length) + masked.slice(at + alias.length);
      }
    }
    found.sort((a, b) => a.start - b.start);
    const modify = MODIFY.test(clause);
    const each = EACH.exec(masked);
    const eachQty = each && found.length >= 2 ? parseQuantityToken(each[1]) : null;
    let consumedUntil = 0; // 已被前一品項取用的數量範圍，不可重複使用
    found.forEach((hit, index) => {
      const nextStart = found[index + 1]?.start ?? masked.length;
      const after = masked.slice(hit.end, nextStart);
      const beforeFrom = Math.max(index ? found[index - 1].end : 0, consumedUntil);
      const before = beforeFrom < hit.start ? masked.slice(beforeFrom, hit.start) : '';
      const negated = NEGATE_BEFORE.test(before) || NEGATE_AFTER.test(after);
      const rawAfter = AFTER_QTY.exec(after);
      // 中文數字後沒有單位（如「一定」）不算數量；阿拉伯數字或 x2 可省略單位。
      const afterMatch = rawAfter && (rawAfter[1] || rawAfter[3] || /^\d/.test(rawAfter[2])) ? rawAfter : null;
      const beforeMatch = afterMatch ? null : BEFORE_QTY.exec(before);
      let quantity: number | null = eachQty;
      let negatedAfterQty = false;
      if (afterMatch) {
        quantity = parseQuantityToken(afterMatch[2]);
        consumedUntil = hit.end + afterMatch[0].length;
        negatedAfterQty = NEGATE_AFTER.test(after.slice(afterMatch[0].length)); // 「芋頭糕2條不要了」
      } else if (beforeMatch) {
        quantity = parseQuantityToken(beforeMatch[1]);
        negatedAfterQty = NEGATE_BEFORE.test(before.slice(0, beforeMatch.index)); // 「不要2條原味」
      }
      mentions.push({ productId: hit.productId, quantity, source: clause, uncertain: modify, negated: negated || negatedAfterQty });
    });
    if (!found.length && /(取消|不訂了|不要了|不用了|先不要)/.test(clause)) cancelAll = true;
    if (!found.length) {
      for (const match of masked.matchAll(LOOSE_QTY)) {
        const quantity = parseQuantityToken(match[1]);
        if (quantity) untargeted.push({ quantity, source: clause, negated: NEGATE_ANY.test(clause), uncertain: modify });
      }
    }
  }
  return { mentions, untargeted, cancelAll };
}
