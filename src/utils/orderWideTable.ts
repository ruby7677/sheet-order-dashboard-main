import { FilterCriteria } from '@/types/filters';
import { Order, OrderStatusValue } from '@/types/order';
import { getExternalOrderNote } from '@/services/orderService';

export type OrderViewMode = 'standard' | 'wide';
export type WideDensity = 'compact' | 'comfortable';
export type WidePageSize = 20 | 50 | 'all';
export type WideSortKey = 'orderNumber' | 'dueDate' | 'deliveryMethod' | 'total' | 'status';
export type WideSortDir = 'asc' | 'desc';

export interface WideSortState {
  key: WideSortKey;
  dir: WideSortDir;
}

export type WideOptionalColumnKey =
  | 'dueDate'
  | 'phone'
  | 'deliveryMethod'
  | 'address'
  | 'items'
  | 'total'
  | 'paymentMethod'
  | 'status'
  | 'paymentStatus'
  | 'customerNote'
  | 'adminNote'
  | 'contact'
  | 'createdAt';

export interface WideColumnDef {
  key: WideOptionalColumnKey;
  label: string;
  defaultVisible: boolean;
}

export const WIDE_OPTIONAL_COLUMNS: readonly WideColumnDef[] = [
  { key: 'dueDate', label: '到貨日／時段', defaultVisible: true },
  { key: 'phone', label: '電話', defaultVisible: true },
  { key: 'deliveryMethod', label: '配送方式', defaultVisible: true },
  { key: 'address', label: '地址／門市', defaultVisible: true },
  { key: 'items', label: '訂購商品明細', defaultVisible: true },
  { key: 'total', label: '總金額', defaultVisible: true },
  { key: 'paymentMethod', label: '付款方式', defaultVisible: true },
  { key: 'status', label: '訂單狀態', defaultVisible: true },
  { key: 'paymentStatus', label: '款項狀態', defaultVisible: true },
  { key: 'customerNote', label: '客戶備註', defaultVisible: true },
  { key: 'adminNote', label: '內部備註', defaultVisible: true },
  { key: 'contact', label: '聯絡／社群', defaultVisible: false },
  { key: 'createdAt', label: '下單時間', defaultVisible: false },
] as const;

export const WIDE_OPTIONAL_COLUMN_KEYS: readonly WideOptionalColumnKey[] = WIDE_OPTIONAL_COLUMNS.map(
  (col) => col.key
);

export const DEFAULT_HIDDEN_COLUMNS: readonly WideOptionalColumnKey[] = WIDE_OPTIONAL_COLUMNS.filter(
  (col) => !col.defaultVisible
).map((col) => col.key);

export const DEFAULT_WIDE_SORT: WideSortState = { key: 'orderNumber', dir: 'asc' };

export const WIDE_MAX_ALL_ROWS = 200;

export interface QuickEditPolicy {
  canEditStatus: boolean;
  canEditPayment: boolean;
  statusReason?: string;
  paymentReason?: string;
}

/** 寬表、手機版、詳情共用的行內快切權限判定（Phase 4A 預備、Phase 4B 共用） */
export function getQuickEditPolicy(order: Order, hasUnresolvedResult = false): QuickEditPolicy {
  if (hasUnresolvedResult) {
    return {
      canEditStatus: false,
      canEditPayment: false,
      statusReason: '前次更新結果待確認，請先重新確認結果',
      paymentReason: '前次更新結果待確認，請先重新確認結果',
    };
  }
  if (order.can_manage === false) {
    return {
      canEditStatus: false,
      canEditPayment: false,
      statusReason: '目前為唯讀狀態，無法修改',
      paymentReason: '目前為唯讀狀態，無法修改',
    };
  }
  if (order.operation_pending) {
    return {
      canEditStatus: false,
      canEditPayment: false,
      statusReason: '訂單有未完成操作，暫時鎖定編輯',
      paymentReason: '訂單有未完成操作，暫時鎖定編輯',
    };
  }
  if (order.lifecycle_state === 'archived') {
    return {
      canEditStatus: false,
      canEditPayment: false,
      statusReason: '已封存訂單不可修改',
      paymentReason: '已封存訂單不可修改',
    };
  }
  if (order.order_type === 'legacy_import') {
    return {
      canEditStatus: false,
      canEditPayment: false,
      statusReason: '歷史匯入單不可直接修改',
      paymentReason: '歷史匯入單不可直接修改',
    };
  }

  const canEditStatus = order.status !== '取消訂單';
  const statusReason = canEditStatus ? undefined : '已取消訂單不可恢復狀態';

  const canEditPayment = order.order_type !== 'reship';
  const paymentReason = canEditPayment ? undefined : '補寄單固定為零元，無須修改款項';

  return { canEditStatus, canEditPayment, statusReason, paymentReason };
}

export function formatDeliveryShort(method?: string): string {
  if (!method) return '未指定';
  if (method.includes('7-11')) return '7-11';
  if (method.includes('宅配')) return '宅配';
  if (method.includes('自取') || method.includes('門市取貨')) return '自取';
  return method;
}

export interface WideAddressDisplay {
  isCvs: boolean;
  storeId: string;
  storeName: string;
  address: string;
  copyText: string;
}

/** 7-11 優先醒目標示 6 碼店號＋門市名稱，並去除 deliveryAddress 尾端重複的 6 碼店號 */
export function formatWideAddress(order: Pick<Order, 'deliveryMethod' | 'deliveryAddress' | 'store_id' | 'store_name' | 'store_address'>): WideAddressDisplay {
  const explicitId = (order.store_id || '').trim();
  const storeName = (order.store_name || '').trim();
  const rawAddress = (order.deliveryAddress || order.store_address || '').trim();
  const isCvs = Boolean(explicitId) || (order.deliveryMethod || '').includes('7-11');

  if (!isCvs) {
    return { isCvs: false, storeId: '', storeName: '', address: rawAddress, copyText: rawAddress };
  }

  const storeId =
    explicitId ||
    rawAddress.match(/(?:^|\D)(\d{6})[)）]?\s*$/)?.[1] ||
    '';

  let cleanedAddress = rawAddress;
  if (storeId && /^\d{6}$/.test(storeId)) {
    const trailingSameId = new RegExp(`(?:\\s*[（(]?${storeId}[)）]?)+\\s*$`);
    cleanedAddress = cleanedAddress.replace(trailingSameId, '').trim();
  }

  // 若去除店號後僅剩門市名稱且與 storeName 相同，避免重複顯示
  const addressPart = storeName && cleanedAddress === storeName ? '' : cleanedAddress;
  const copyParts = [storeId, storeName, addressPart].filter(Boolean);

  return {
    isCvs: true,
    storeId,
    storeName,
    address: addressPart,
    copyText: copyParts.join(' ') || rawAddress,
  };
}

export interface WideNotesDisplay {
  customerNote: string;
  isImportedFallback: boolean;
  adminNote: string;
  adminSameAsLeft: boolean;
}

export function getWideNotesInfo(
  order: Pick<Order, 'isD1' | 'source' | 'customer_note' | 'admin_note' | 'notes'>
): WideNotesDisplay {
  const customerNote = getExternalOrderNote(order);
  const hasExplicitCustomerNote = Boolean((order.customer_note || '').trim());
  const adminNote = (order.admin_note || '').trim();
  const isImportedFallback =
    order.source === 'sheet_import' && !hasExplicitCustomerNote && Boolean(customerNote);
  const adminSameAsLeft =
    order.source === 'sheet_import' && !hasExplicitCustomerNote && Boolean(adminNote);

  return { customerNote, isImportedFallback, adminNote, adminSameAsLeft };
}

const STATUS_WORKFLOW_RANK: Record<OrderStatusValue, number> = {
  '訂單確認中': 0,
  '已抄單': 1,
  '已出貨': 2,
  '取消訂單': 3,
  legacy_status_unknown: 4,
};

function compareOrderNumberAsc(a: Order, b: Order): number {
  return String(a.orderNumber || '').localeCompare(String(b.orderNumber || ''), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

export function sortWideOrders(orders: Order[], sort: WideSortState): Order[] {
  const factor = sort.dir === 'asc' ? 1 : -1;
  return [...orders].sort((a, b) => {
    let diff = 0;
    switch (sort.key) {
      case 'orderNumber':
        diff = compareOrderNumberAsc(a, b) * factor;
        break;
      case 'dueDate': {
        const aEmpty = !a.dueDate;
        const bEmpty = !b.dueDate;
        // 無日期單固定排尾（不受升／降冪影響）
        if (aEmpty && bEmpty) diff = 0;
        else if (aEmpty) return 1;
        else if (bEmpty) return -1;
        else diff = a.dueDate.localeCompare(b.dueDate) * factor;
        break;
      }
      case 'deliveryMethod':
        diff = (a.deliveryMethod || '').localeCompare(b.deliveryMethod || '', 'zh-Hant') * factor;
        break;
      case 'total': {
        const aUnknown = a.amount_state === 'unknown';
        const bUnknown = b.amount_state === 'unknown';
        if (aUnknown && bUnknown) diff = 0;
        else if (aUnknown) return 1;
        else if (bUnknown) return -1;
        else {
          const aVal = a.order_type === 'reship' ? 0 : a.total;
          const bVal = b.order_type === 'reship' ? 0 : b.total;
          diff = (aVal - bVal) * factor;
        }
        break;
      }
      case 'status': {
        const aRank = STATUS_WORKFLOW_RANK[a.status] ?? 99;
        const bRank = STATUS_WORKFLOW_RANK[b.status] ?? 99;
        diff = (aRank - bRank) * factor;
        break;
      }
    }
    return diff !== 0 ? diff : compareOrderNumberAsc(a, b);
  });
}

export function orderMatchesFilters(order: Order, filters: FilterCriteria): boolean {
  if (filters.status && filters.status !== '所有狀態' && order.status !== filters.status) {
    return false;
  }
  if (
    filters.paymentStatus &&
    filters.paymentStatus !== '所有付款狀態' &&
    (order.paymentStatus || '') !== filters.paymentStatus
  ) {
    return false;
  }
  if (
    filters.deliveryMethod &&
    filters.deliveryMethod !== '所有配送方式' &&
    order.deliveryMethod !== filters.deliveryMethod
  ) {
    return false;
  }
  if (filters.orderType && order.order_type !== filters.orderType) {
    return false;
  }
  if (filters.dueMissing && Boolean(order.dueDate)) {
    return false;
  }
  return true;
}

export interface ProductQuantitySummary {
  product: string;
  quantity: number;
}

export interface WideTotalsResult {
  activeCount: number;
  reshipCount: number;
  canceledCount: number;
  mismatchedCount: number;
  totalAmount: number;
  totalOnlyCount: number;
  unknownAmountCount: number;
  unparsedItemsCount: number;
  pendingItems: ProductQuantitySummary[];
  shippedItems: ProductQuantitySummary[];
  unknownStatusItems: ProductQuantitySummary[];
}

function addItemsToMap(map: Map<string, number>, order: Order): void {
  for (const item of order.items) {
    const key = (item.product || '').trim();
    if (!key) continue;
    const qty = Number(item.quantity);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    map.set(key, (map.get(key) ?? 0) + qty);
  }
}

function toSortedSummary(map: Map<string, number>): ProductQuantitySummary[] {
  return Array.from(map.entries())
    .map(([product, quantity]) => ({ product, quantity }))
    .sort((a, b) => b.quantity - a.quantity || a.product.localeCompare(b.product, 'zh-Hant'));
}

/**
 * 合計列嚴格依序套用 5 條決策規則（見 Phase 4 規格 §5.2）：
 * 1. 排除不符篩選之列
 * 2. 取消單僅計已取消筆數，排除於有效筆數、金額與數量
 * 3. 有效金額僅依 amount_state（unknown 絕不讀 order.total）
 * 4. 數量先排除 legacy_unparsed，再依 status 分「待出貨／已出貨／狀態不明」
 * 5. 以 item.product.trim() 合併商品加總
 */
export function computeWideTotals(
  orders: Order[],
  mismatchedIds?: ReadonlySet<string>
): WideTotalsResult {
  let activeCount = 0;
  let reshipCount = 0;
  let canceledCount = 0;
  let mismatchedCount = 0;
  let totalAmount = 0;
  let totalOnlyCount = 0;
  let unknownAmountCount = 0;
  let unparsedItemsCount = 0;

  const pendingMap = new Map<string, number>();
  const shippedMap = new Map<string, number>();
  const unknownStatusMap = new Map<string, number>();

  for (const order of orders) {
    // 規則 1：不符篩選
    if (mismatchedIds?.has(order.id)) {
      mismatchedCount += 1;
      continue;
    }

    // 規則 2：取消單優先排除
    if (order.status === '取消訂單') {
      canceledCount += 1;
      continue;
    }

    // 規則 3：有效筆數與金額（僅依 amount_state 判定）
    activeCount += 1;
    if (order.order_type === 'reship') {
      reshipCount += 1;
    }

    const amountState = order.amount_state ?? 'exact';
    if (amountState === 'unknown') {
      unknownAmountCount += 1;
    } else if (amountState === 'total_only') {
      totalOnlyCount += 1;
      totalAmount += Number.isFinite(order.total) ? order.total : 0;
    } else {
      const amount = order.order_type === 'reship' ? 0 : order.total;
      totalAmount += Number.isFinite(amount) ? amount : 0;
    }

    // 規則 4 & 5：商品備貨數量
    if (order.legacy_unparsed === true) {
      unparsedItemsCount += 1;
      continue;
    }

    if (order.status === '訂單確認中' || order.status === '已抄單') {
      addItemsToMap(pendingMap, order);
    } else if (order.status === '已出貨') {
      addItemsToMap(shippedMap, order);
    } else {
      addItemsToMap(unknownStatusMap, order);
    }
  }

  return {
    activeCount,
    reshipCount,
    canceledCount,
    mismatchedCount,
    totalAmount,
    totalOnlyCount,
    unknownAmountCount,
    unparsedItemsCount,
    pendingItems: toSortedSummary(pendingMap),
    shippedItems: toSortedSummary(shippedMap),
    unknownStatusItems: toSortedSummary(unknownStatusMap),
  };
}
