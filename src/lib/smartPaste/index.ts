import type { ManualOrderFields } from '@/components/ManualOrderFormSections';
import { PRODUCT_ALIAS_GROUPS, SMART_PASTE_MAX_LENGTH } from '@/config/smartPasteConfig';
import { getAvailableManualDates } from '@/lib/manualOrderForm';
import type { ManualOptions } from '@/services/manualOrderService';
import { collectAmbiguous, productLimit, stripAddresses } from './ambiguous';
import { scanAddresses, scanNames, scanPhones, SENDER_ROLE, type ParsedAddress } from './fields';
import { normalizeText, splitLines } from './normalize';
import { resolveAliases, scanProducts } from './products';
import { segmentConversation } from './segments';
import { detectDelivery, detectPayment, detectTimeSlot, scanAmounts, scanDates } from './signals';
import type { SmartPasteCandidate, SmartPasteResult, SmartPasteSource } from './types';

export type * from './types';

export interface ParseSmartPasteInput {
  text: string;
  options: ManualOptions;
  source: SmartPasteSource;
  currentFields?: Partial<Pick<ManualOrderFields, 'deliveryMethod' | 'contactMethod'>>;
}

export const addressKey = (item: ParsedAddress) => `${item.district ?? ''}|${item.area ?? ''}|${item.address}`;

function emptyResult(warnings: string[], speakerMode: SmartPasteResult['speakerMode'] = 'resolved'): SmartPasteResult {
  return { fields: {}, quantities: {}, candidates: [], dateMentions: [], amountMentions: [], speakerMode, confidence: {}, warnings, empty: true };
}

/** 規則式解析聊天文字（純函式，不呼叫網路、不寫入儲存）。只有確定是客人說的內容才進「填入」層。 */
export function parseSmartPaste({ text, options, source, currentFields }: ParseSmartPasteInput): SmartPasteResult {
  if (text.length > SMART_PASTE_MAX_LENGTH) {
    return emptyResult([`內容過長（超過 ${SMART_PASTE_MAX_LENGTH} 字），請只複製這張訂單相關的訊息後再貼上`]);
  }
  const { segments, speakerMode, cancelTitle } = segmentConversation(splitLines(normalizeText(text)), source);
  const result = emptyResult([], speakerMode);
  const { fields, confidence, warnings, candidates } = result;
  const candidate = (item: SmartPasteCandidate) => {
    if (!candidates.some((c) => c.field === item.field && c.value === item.value && c.productId === item.productId)) candidates.push(item);
  };
  if (cancelTitle) warnings.push('標題含「取消」，請核對這筆是否仍要建單');
  if (speakerMode === 'unknown') warnings.push('無法確認哪些是客人說的，解析結果只列為候選，請逐項採用');
  else if (speakerMode === 'partial') warnings.push('部分訊息無法確認是誰說的，已列為候選或收件資料卡片');

  const customer = segments.filter((s) => s.speaker === 'customer');
  const customerLines = customer.flatMap((s) => s.lines);
  const ambiguousBlocks = segments.filter((s) => s.speaker === 'ambiguous').map((s) => s.lines);
  if (customerLines.some((line) => line.includes('取消'))) warnings.push('客人訊息提到「取消」，請核對');

  // 電話、地址與姓名：先判斷是否有兩位收件人，再決定要不要填。
  const phones: string[] = [];
  const incomplete: string[] = [];
  for (const s of customer) {
    const scan = scanPhones(s.lines);
    scan.phones.forEach((p) => !phones.includes(p) && phones.push(p));
    scan.incomplete.forEach((p) => !incomplete.includes(p) && incomplete.push(p));
  }
  for (const short of incomplete) warnings.push(`電話「${short}」位數不足，請對照原對話`);
  if ([...customerLines, ...ambiguousBlocks.flat()].some((line) => SENDER_ROLE.test(line))) {
    warnings.push('對話含寄件人／訂購人資料，未當成收件資料，請確認');
  }
  const addressScans = customer.map((s) => scanAddresses(s.lines));
  const addresses = addressScans.flatMap((scan) => scan.addresses); // 依出現順序
  const distinctCount = new Set(addresses.map(addressKey)).size;
  if (addressScans.some((scan) => scan.floorAmbiguous)) warnings.push('有樓層夾在兩個地址之間，無法判斷屬於哪一個，請手動補上');
  const names = scanNames(customerLines);
  const strongNames = [...new Set(names.filter((n) => n.kind === 'label' || n.kind === 'receiver').map((n) => n.name))];
  const recipientNames = [...new Set(names.filter((n) => n.kind !== 'order' && n.kind !== 'mention').map((n) => n.name))];
  if (strongNames.length > 1 || (recipientNames.length > 1 && distinctCount > 1)) {
    warnings.push('對話中出現兩位收件人，請分開建單；姓名、電話、地址只列為候選');
    phones.forEach((value) => candidate({ field: 'phone', value, source: customerLines.join(' ') }));
    addresses.forEach((a) => candidate({ field: 'address', value: a.matched, source: a.raw }));
  } else {
    if (phones.length === 1) {
      fields.phone = phones[0];
      confidence.phone = 'high';
      if (!currentFields?.contactMethod || currentFields.contactMethod === '電話') fields.contactMethod = '電話';
    } else if (phones.length > 1) {
      result.phoneCandidates = phones;
      warnings.push(`找到多支電話（${phones.join('、')}），請選擇正確的一支`);
    }
    const last = addresses.at(-1);
    if (distinctCount > 1 && !last?.corrected) {
      [...new Map(addresses.map((a) => [addressKey(a), a])).values()].forEach((a) => candidate({ field: 'address', value: a.matched, source: a.raw }));
      warnings.push('對話中出現多個地址，請選擇正確的一個');
    } else if (last) {
      fillAddress(result, last, addressScans.some((scan) => scan.floorMerged), distinctCount > 1, candidate);
    }
    if (strongNames.length === 1) {
      fields.customerName = strongNames[0];
      confidence.customerName = 'high';
    }
  }
  for (const hit of names) if (fields.customerName !== hit.name) candidate({ field: 'customerName', value: hit.name, source: hit.source });
  if (!fields.customerName && !candidates.some((c) => c.field === 'customerName') && customerLines.length) {
    warnings.push('沒有找到收件人姓名，請手動填寫');
  }

  // 配送
  const delivery = detectDelivery(customerLines);
  if (delivery.otherStore) warnings.push('客人提到其他超商，系統只支援 7-11 門市取貨，請確認');
  if (delivery.conflict) warnings.push('同時提到不同的配送方式，請確認');
  else if (delivery.method && (delivery.candidateOnly || (delivery.method === '來店自取' && addresses.length))) {
    candidate({ field: 'deliveryMethod', value: delivery.method, source: delivery.source ?? customerLines.join(' ') });
    warnings.push('配送方式不確定（問句、泛稱或與地址矛盾），已列為候選');
  } else if (delivery.method) {
    fields.deliveryMethod = delivery.method;
    confidence.deliveryMethod = 'high';
  } else if (addresses.length) {
    candidate({ field: 'deliveryMethod', value: '宅配到府', source: addresses.at(-1)!.raw });
    confidence.deliveryMethod = 'low';
  }
  if (delivery.storeQuery && fields.deliveryMethod === '7-11門市') {
    result.storeQuery = delivery.storeQuery;
    confidence.storeName = 'low';
  }

  // 付款、金額、時段
  const payment = detectPayment(customerLines);
  if (payment.unsupported) warnings.push('客人提到系統不支援的付款方式（例如刷卡），請手動確認');
  else if (payment.paidClaim && !payment.choice) {
    result.paidClaim = payment.paidClaim;
    warnings.push('客人自稱已付款但沒說付款方式，請對帳確認');
  }
  if (payment.conflict) warnings.push('同時提到貨到付款與轉帳，請確認付款方式');
  else if (payment.choice && payment.candidateOnly) {
    candidate({ field: 'paymentChoice', value: payment.choice, source: payment.source ?? '' });
    warnings.push('付款方式是問句，已列為候選');
  } else if (payment.choice) {
    result.paymentChoice = payment.choice;
    confidence.paymentChoice = payment.choice === 'cash-on-delivery' ? 'high' : 'low';
    if (payment.paidClaim) {
      result.paidClaim = payment.paidClaim;
      warnings.push('客人自稱已付款，請對帳後再手動改為已收費');
    }
  }
  result.amountMentions = scanAmounts(customerLines);
  const slot = detectTimeSlot(customerLines);
  if (slot.value) {
    fields.preferredTime = slot.value;
    confidence.preferredTime = 'low';
  }
  if (slot.evening) warnings.push('客人提到晚上送，系統只有上午／下午可選，請手動確認');

  // 商品
  const { entries, unresolved } = resolveAliases(options.products);
  const allText = segments.flatMap((s) => s.lines).join('');
  for (const match of unresolved) {
    const group = PRODUCT_ALIAS_GROUPS.find((g) => g.match === match);
    if (group?.aliases.some((alias) => allText.includes(alias))) warnings.push(`「${match}」對不到目前的商品，請手選數量`);
  }
  fillProducts(result, scanProducts(stripAddresses(customerLines, addresses), entries), options, candidate);

  // 發話者不明段落：只產生候選與收件資料卡片
  if (ambiguousBlocks.length) collectAmbiguous(result, ambiguousBlocks, entries, options, candidate);

  // 日期：只列客人原句
  const method = fields.deliveryMethod ?? currentFields?.deliveryMethod ?? '宅配到府';
  result.dateMentions = scanDates(customerLines, getAvailableManualDates(options, method));

  result.empty =
    !Object.keys(fields).length && !Object.keys(result.quantities).length && !candidates.length &&
    !result.recipientCard && !result.dateMentions.length && !result.paymentChoice && !result.phoneCandidates;
  if (result.empty && !warnings.length) warnings.push('沒有找到訂單資訊');
  return result;
}

function fillAddress(
  result: SmartPasteResult,
  chosen: ParsedAddress,
  merged: boolean,
  hadEarlier: boolean,
  candidate: (item: SmartPasteCandidate) => void
) {
  const { fields, confidence, warnings } = result;
  if (chosen.ambiguousArea || !chosen.district || !chosen.area || !/\d\s*號/.test(chosen.address)) {
    candidate({ field: 'address', value: chosen.matched, source: chosen.raw });
    warnings.push(`地址「${chosen.matched}」不完整（縣市、區或門牌無法確定），請手動確認`);
    return;
  }
  fields.district = chosen.district;
  fields.area = chosen.area;
  fields.address = chosen.address;
  confidence.address = merged || hadEarlier ? 'low' : 'high';
  if (merged) warnings.push('樓層已自動合併進地址，請確認');
  if (hadEarlier) warnings.push('客人更正過地址，已採用更正後的地址，請確認');
}

function fillProducts(
  result: SmartPasteResult,
  scan: ReturnType<typeof scanProducts>,
  options: ManualOptions,
  candidate: (item: SmartPasteCandidate) => void
) {
  const { warnings, confidence } = result;
  const blocked = new Set<string>();
  const chosen = new Map<string, { quantity: number; source: string }>();
  const nameOf = (id: string) => options.products.find((p) => p.id === id)?.name ?? id;
  for (const m of scan.mentions) {
    if (m.negated || m.uncertain) {
      blocked.add(m.productId);
      if (!m.negated && m.quantity && m.quantity <= productLimit(options, m.productId)) {
        candidate({ field: 'quantities', value: m.quantity, productId: m.productId, source: m.source });
      }
      warnings.push(`「${m.source}」含${m.negated ? '取消／否定' : '改單'}語句，「${nameOf(m.productId)}」未自動填入數量`);
    } else if (m.quantity === null) {
      if (!chosen.has(m.productId)) warnings.push(`「${nameOf(m.productId)}」沒有寫數量，請手選`);
    } else {
      const previous = chosen.get(m.productId);
      if (previous && previous.quantity !== m.quantity) warnings.push(`「${nameOf(m.productId)}」出現多個數量，已採用最後一次（${m.source}）`);
      chosen.set(m.productId, { quantity: m.quantity, source: m.source });
    }
  }
  // 沒寫品名的改單／否定（例如「改成3條」）無法判斷改哪一項：所有品項都不自動填。
  if ((scan.cancelAll || scan.untargeted.some((u) => u.negated || u.uncertain)) && chosen.size) {
    for (const id of chosen.keys()) blocked.add(id);
    warnings.push('對話中有改單或取消語句，無法確定改哪個商品，數量改列為候選');
  }
  for (const id of blocked) {
    const last = chosen.get(id);
    if (last && last.quantity <= productLimit(options, id)) candidate({ field: 'quantities', value: last.quantity, productId: id, source: last.source });
    chosen.delete(id);
  }
  const active = options.products.filter((p) => p.is_active !== false);
  const usable = scan.untargeted.filter((u) => !u.negated && !u.uncertain);
  if (!scan.mentions.length && scan.untargeted.length) {
    if (active.length === 1 && usable.length && usable.length === scan.untargeted.length) {
      chosen.set(active[0].id, { quantity: usable.at(-1)!.quantity, source: usable.at(-1)!.source });
      confidence.quantities = 'low';
    } else {
      warnings.push(`有數量但無法確定商品或含否定語句：「${scan.untargeted.map((u) => u.source).join('」「')}」，請手選`);
    }
  }
  for (const [productId, { quantity }] of chosen) {
    const limit = productLimit(options, productId);
    if (quantity > limit || quantity <= 0) {
      (result.overLimit ??= []).push({ productId, requested: quantity, limit });
      warnings.push(`「${nameOf(productId)}」要求 ${quantity}，超過目前上限 ${limit}，未自動填入`);
    } else {
      result.quantities[productId] = quantity;
    }
  }
  if (Object.keys(result.quantities).length && !confidence.quantities) confidence.quantities = 'high';
}
