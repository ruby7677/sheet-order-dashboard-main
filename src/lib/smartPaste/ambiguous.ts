import type { ManualOptions } from '@/services/manualOrderService';
import { scanAddresses, scanNames, scanPhones, type ParsedAddress } from './fields';
import { resolveAliases, scanProducts } from './products';
import { detectDelivery, detectPayment } from './signals';
import type { SmartPasteCandidate, SmartPasteResult } from './types';

const FLOOR_FRAGMENT = /^(?:\d+樓(?:之\d+)?|之\d+|\d+室)$/;
const key = (item: ParsedAddress) => `${item.district ?? ''}|${item.area ?? ''}|${item.address}`;

/** 單品上限：min(100, 庫存)。 */
export function productLimit(options: ManualOptions, productId: string): number {
  return Math.min(100, options.products.find((p) => p.id === productId)?.stock_quantity ?? 0);
}

/** 商品解析前移除地址片段與樓層碎片，避免門牌數字被當成數量。 */
export function stripAddresses(lines: string[], addresses: ParsedAddress[]): string[] {
  return lines
    .filter((line) => !FLOOR_FRAGMENT.test(line))
    .map((line) => addresses.reduce((text, a) => (a.raw === line ? text.replace(a.matched, ' ') : text), line));
}

/** 發話者不明段落：一組無衝突的收件資料做成卡片，其餘只列候選；商品候選同樣套用上限。 */
export function collectAmbiguous(
  result: SmartPasteResult,
  blocks: string[][],
  entries: ReturnType<typeof resolveAliases>['entries'],
  options: ManualOptions,
  candidate: (item: SmartPasteCandidate) => void
) {
  for (const lines of blocks) {
    const source = lines.join(' ');
    const phones = scanPhones(lines).phones;
    const scan = scanAddresses(lines);
    const addresses = [...new Map(scan.addresses.map((a) => [key(a), a])).values()];
    const names = [...new Set(scanNames(lines).map((n) => n.name))];
    const conflict = phones.length > 1 || addresses.length > 1 || names.length > 1;
    const address = addresses[0];
    const completeAddress = address && address.district && address.area && /\d\s*號/.test(address.address) ? address : undefined;
    const filled = [phones[0], completeAddress, names[0]].filter(Boolean).length;
    if (!conflict && filled >= 2 && !result.recipientCard && (!address || completeAddress)) {
      result.recipientCard = {
        source,
        ...(names[0] ? { customerName: names[0] } : {}),
        ...(phones[0] ? { phone: phones[0] } : {}),
        ...(completeAddress ? { district: completeAddress.district, area: completeAddress.area, address: completeAddress.address } : {}),
      };
      if (scan.floorMerged) result.warnings.push('收件資料卡片的樓層是自動合併的，請確認');
    } else {
      phones.forEach((value) => candidate({ field: 'phone', value, source }));
      names.forEach((value) => candidate({ field: 'customerName', value, source }));
      addresses.forEach((a) => candidate({ field: 'address', value: a.matched, source: a.raw }));
    }
    const products = scanProducts(stripAddresses(lines, scan.addresses), entries);
    for (const m of products.mentions) {
      if (m.negated || m.quantity === null) continue;
      if (m.quantity > productLimit(options, m.productId)) {
        result.warnings.push(`候選商品數量 ${m.quantity} 超過目前上限，請手動處理`);
        continue;
      }
      candidate({ field: 'quantities', value: m.quantity, productId: m.productId, source: m.source });
    }
    const delivery = detectDelivery(lines);
    if (delivery.method && !delivery.conflict) candidate({ field: 'deliveryMethod', value: delivery.method, source: delivery.source ?? source });
    const payment = detectPayment(lines);
    if (payment.choice) candidate({ field: 'paymentChoice', value: payment.choice, source: payment.source ?? source });
  }
}
