import type { ManualOrderFields, PaymentChoice } from '@/components/ManualOrderFormSections';
import { SELF_PICKUP_ADDRESS } from '@/data/taiwanDistricts';
import { INITIAL_MANUAL_FIELDS } from '@/lib/manualOrderForm';
import type { ManualOptions } from '@/services/manualOrderService';
import { productLimit } from './ambiguous';
import { parseAddressLine } from './fields';
import type { RecipientCard, SmartPasteCandidate, SmartPasteResult } from './types';

export type FieldKey = keyof ManualOrderFields;

/** 智慧貼上要保護的「已手改」鍵：表單欄位、paymentChoice、storeQuery、q:<productId>。 */
export type TouchedKey = FieldKey | 'paymentChoice' | 'storeQuery' | `q:${string}`;

export interface FormSnapshot {
  options: ManualOptions;
  fields: ManualOrderFields;
  quantities: Record<string, number>;
  paymentChoice: PaymentChoice;
  storeQuery: string;
  touched: ReadonlySet<TouchedKey>;
}

export interface ApplyPlan {
  fields: Partial<ManualOrderFields>;
  quantities: Record<string, number>;
  paymentChoice?: Exclude<PaymentChoice, ''>;
  storeQuery?: string;
  lowFields: FieldKey[];
  /** 會改掉或清掉的既有內容；非空時須先經接單者確認。 */
  changes: Array<{ label: string; from: string; to: string }>;
  /** 未自動套用的原因（顯示給接單者）。 */
  notes?: string[];
}

export const FIELD_LABELS: Record<FieldKey | 'quantities' | 'paymentChoice', string> = {
  customerName: '客戶姓名', phone: '電話', deliveryMethod: '配送方式', district: '縣市', area: '區／鄉／鎮', address: '地址',
  storeName: '門市', storeAddress: '門市地址', storeId: '門市店號', preferredDate: '日期', preferredTime: '時段',
  contactMethod: '聯繫方式', socialAccount: '社群帳號', paymentMethod: '付款方式', paymentStatus: '收款狀態', notes: '備註',
  quantities: '商品數量', paymentChoice: '付款方式',
};

const PAYMENT_LABEL: Record<PaymentChoice, string> = {
  '': '', 'cash-on-delivery': '貨到付款', 'bank-unpaid': '銀行轉帳（未收費）', 'bank-paid': '銀行轉帳（已收費）',
};
const LOCATION_KEYS: FieldKey[] = ['district', 'area', 'address', 'storeName', 'storeAddress', 'storeId'];
const emptyPlan = (): ApplyPlan => ({ fields: {}, quantities: {}, lowFields: [], changes: [] });
const isInitial = (fields: ManualOrderFields, key: FieldKey) => fields[key] === INITIAL_MANUAL_FIELDS[key] || fields[key] === '';

/** 切換配送方式時一併重設地點與日期欄位（與表單的配送方式切換一致）。 */
function methodPatch(method: ManualOrderFields['deliveryMethod']): Partial<ManualOrderFields> {
  return {
    deliveryMethod: method, preferredDate: '', district: '', area: '', storeName: '', storeAddress: '', storeId: '',
    address: method === '來店自取' ? SELF_PICKUP_ADDRESS : '',
  };
}

/** 由套用前後的完整差異產生確認清單（含連帶清掉的地點、日期、搜尋字與各品項數量）。 */
export function describeChanges(plan: ApplyPlan, snap: FormSnapshot): ApplyPlan['changes'] {
  const changes: ApplyPlan['changes'] = [];
  for (const [key, to] of Object.entries(plan.fields) as Array<[FieldKey, string]>) {
    const from = snap.fields[key];
    // 從未手改的初始預設值（例如「不指定」「電話」）與自取固定店址不算既有內容；手動選回預設值則算
    const untouchedDefault = from === INITIAL_MANUAL_FIELDS[key] && !snap.touched.has(key);
    if (from && from !== to && !untouchedDefault && !(key === 'address' && from === SELF_PICKUP_ADDRESS)) {
      changes.push({ label: FIELD_LABELS[key], from, to: to || '（清空）' });
    }
  }
  if (plan.storeQuery !== undefined && snap.storeQuery.trim() && snap.storeQuery !== plan.storeQuery) {
    changes.push({ label: '門市搜尋字', from: snap.storeQuery, to: plan.storeQuery });
  }
  for (const [id, to] of Object.entries(plan.quantities)) {
    const from = snap.quantities[id] ?? 0;
    const name = snap.options.products.find((p) => p.id === id)?.name ?? id;
    if ((from || snap.touched.has(`q:${id}`)) && from !== to) changes.push({ label: `${name}數量`, from: String(from), to: String(to) });
  }
  if (plan.paymentChoice && snap.paymentChoice && plan.paymentChoice !== snap.paymentChoice) {
    changes.push({ label: FIELD_LABELS.paymentChoice, from: PAYMENT_LABEL[snap.paymentChoice], to: PAYMENT_LABEL[plan.paymentChoice] });
  }
  return changes;
}

/**
 * 依解析結果計算要套用的變更。fill＝只補空白且未手改的欄位（不會清掉任何既有內容）；
 * overwrite＝覆蓋（changes 非空時須先經確認）。日期永不自動填；已收費永不被降級。
 */
export function planSmartPasteApply(result: SmartPasteResult, snap: FormSnapshot, mode: 'fill' | 'overwrite'): ApplyPlan {
  const plan = emptyPlan();
  plan.notes = [];
  const can = (key: TouchedKey, empty: boolean) => mode === 'overwrite' || (!snap.touched.has(key) && empty);

  const method = result.fields.deliveryMethod;
  if (method && method !== snap.fields.deliveryMethod) {
    // 補空欄模式下，地點或日期已有內容（自取固定店址除外）時不切換，避免連帶清掉資料。
    const filled = [...LOCATION_KEYS, 'preferredDate' as FieldKey].some((key) => {
      if (snap.touched.has(key)) return true;
      if (key === 'address' && snap.fields.deliveryMethod === '來店自取') return false;
      return !isInitial(snap.fields, key);
    });
    if (can('deliveryMethod', !filled)) Object.assign(plan.fields, methodPatch(method));
    else plan.notes.push(`客人提到「${method}」，但目前已填地點或日期，未自動切換配送方式，地址與門市也未帶入`);
  }
  const targetMethod = plan.fields.deliveryMethod ?? snap.fields.deliveryMethod;
  // 配送方式衝突未解決時，相依的地址與門市都不套用
  const methodResolved = !method || method === targetMethod;
  const base = { ...snap.fields, ...plan.fields };

  // 收件資料（姓名、電話、地址）視為一組：補空欄模式下與現值矛盾時整組暫停，避免拼出兩個人
  const differs = (current: string, next?: string) => Boolean(next && current && current !== next);
  const newAddress = `${result.fields.district ?? ''}${result.fields.area ?? ''}${result.fields.address ?? ''}`;
  const recipientConflict = mode === 'fill' && (
    differs(snap.fields.customerName, result.fields.customerName) ||
    differs(snap.fields.phone, result.fields.phone) ||
    (snap.fields.deliveryMethod === '宅配到府' && differs(`${snap.fields.district}${snap.fields.area}${snap.fields.address}`, result.fields.address ? newAddress : undefined))
  );
  if (recipientConflict) plan.notes.push('貼上的收件人資料與目前填寫的不同，可能不是同一人，姓名、電話、地址都未帶入');

  for (const key of ['customerName', 'phone', 'preferredTime', 'contactMethod'] as const) {
    const value = result.fields[key];
    if (recipientConflict && (key === 'customerName' || key === 'phone' || key === 'contactMethod')) continue;
    if (value === undefined || value === base[key] || !can(key, isInitial(snap.fields, key))) continue;
    (plan.fields as Record<string, string>)[key] = value;
  }
  if (targetMethod === '宅配到府' && result.fields.address && methodResolved && !recipientConflict) {
    const empty = ['district', 'area', 'address'].every((key) => base[key as FieldKey] === '');
    const touchedLocation = ['district', 'area', 'address'].some((key) => snap.touched.has(key as FieldKey));
    if (mode === 'overwrite' || (empty && !touchedLocation)) {
      plan.fields.district = result.fields.district ?? '';
      plan.fields.area = result.fields.area ?? '';
      plan.fields.address = result.fields.address;
    }
  }
  if (targetMethod === '7-11門市' && methodResolved && result.storeQuery && !base.storeId && can('storeQuery', !snap.storeQuery.trim())) {
    plan.storeQuery = result.storeQuery;
  }
  for (const [productId, quantity] of Object.entries(result.quantities)) {
    const current = snap.quantities[productId] ?? 0;
    if (current === quantity || !can(`q:${productId}`, current === 0)) continue;
    if (quantity > productLimit(snap.options, productId)) continue;
    plan.quantities[productId] = quantity;
  }
  if (result.paymentChoice && result.paymentChoice !== snap.paymentChoice && snap.paymentChoice !== 'bank-paid'
    && can('paymentChoice', snap.paymentChoice === '')) {
    plan.paymentChoice = result.paymentChoice;
  }
  for (const [key, level] of Object.entries(result.confidence)) {
    if (level !== 'low') continue;
    if (key === 'address' && plan.fields.address !== undefined) plan.lowFields.push('address');
    else if (key === 'deliveryMethod') plan.lowFields.push('deliveryMethod');
    else if (key === 'preferredTime' && plan.fields.preferredTime) plan.lowFields.push('preferredTime');
    else if (key === 'paymentChoice' && plan.paymentChoice) plan.lowFields.push('paymentMethod');
    else if (key === 'storeName' && plan.storeQuery) plan.lowFields.push('storeName');
  }
  plan.changes = describeChanges(plan, snap);
  return plan;
}

/** 接單者明確按「採用」一筆候選；會清掉既有內容時，changes 會列出並須確認。 */
export function planCandidate(candidate: SmartPasteCandidate, snap: FormSnapshot): ApplyPlan {
  const plan = emptyPlan();
  const value = String(candidate.value);
  switch (candidate.field) {
    case 'quantities':
      if (candidate.productId && Number(candidate.value) <= productLimit(snap.options, candidate.productId)) {
        plan.quantities[candidate.productId] = Number(candidate.value);
      }
      break;
    case 'paymentChoice':
      if (snap.paymentChoice !== 'bank-paid' && (value === 'cash-on-delivery' || value === 'bank-unpaid')) plan.paymentChoice = value;
      break;
    case 'deliveryMethod':
      if ((value === '宅配到府' || value === '7-11門市' || value === '來店自取') && value !== snap.fields.deliveryMethod) {
        Object.assign(plan.fields, methodPatch(value));
      }
      break;
    case 'address': {
      const parsed = parseAddressLine(value);
      if (snap.fields.deliveryMethod !== '宅配到府') Object.assign(plan.fields, methodPatch('宅配到府'));
      Object.assign(plan.fields, { district: parsed?.district ?? '', area: parsed?.area ?? '', address: parsed?.address ?? value });
      plan.lowFields.push('address');
      break;
    }
    case 'customerName':
    case 'phone':
      plan.fields[candidate.field] = value;
      break;
    default:
      break;
  }
  plan.changes = describeChanges(plan, snap);
  return plan;
}

/** 「採用這組收件資料」：只補空白欄位；卡片姓名或電話與表單現值矛盾時整組不套用。 */
export function planRecipientCard(card: RecipientCard, snap: FormSnapshot): ApplyPlan {
  const plan = emptyPlan();
  const nameConflict = Boolean(card.customerName && snap.fields.customerName && snap.fields.customerName !== card.customerName);
  const phoneConflict = Boolean(card.phone && snap.fields.phone && snap.fields.phone !== card.phone);
  const currentAddress = `${snap.fields.district}${snap.fields.area}${snap.fields.address}`;
  const cardAddress = `${card.district ?? ''}${card.area ?? ''}${card.address ?? ''}`;
  const addressConflict = Boolean(card.address && snap.fields.deliveryMethod === '宅配到府' && snap.fields.address && currentAddress !== cardAddress);
  if (nameConflict || phoneConflict || addressConflict) {
    plan.notes = ['收件資料與目前填寫的姓名、電話或地址不同，可能不是同一人，未套用；請手動核對'];
    return plan;
  }
  if (card.customerName && !snap.fields.customerName) plan.fields.customerName = card.customerName;
  if (card.phone && !snap.fields.phone) plan.fields.phone = card.phone;
  const locationEmpty = !snap.fields.district && !snap.fields.area && !snap.fields.address;
  if (card.address && card.district && card.area && snap.fields.deliveryMethod === '宅配到府' && locationEmpty) {
    Object.assign(plan.fields, { district: card.district, area: card.area, address: card.address });
    plan.lowFields.push('address');
  }
  return plan;
}
