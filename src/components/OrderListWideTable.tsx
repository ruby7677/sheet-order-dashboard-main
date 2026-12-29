import React, { useCallback, useMemo } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { ArrowDown, ArrowUp, ArrowUpDown, ClipboardList } from 'lucide-react';
import { cn } from '@/lib/utils';
import { buildDuplicatePhoneCounts, canonicalizePhone } from '@/services/orderService';
import { useToast } from '@/hooks/use-toast';
import type { Order, OrderStatus, PaymentStatus } from '@/types/order';
import type { InlineUpdatingField, UnresolvedInlineState } from '@/hooks/useOrderInlineMutation';
import {
  WIDE_OPTIONAL_COLUMNS,
  computeWideTotals,
  type WideDensity,
  type WideOptionalColumnKey,
  type WideSortKey,
  type WideSortState,
} from '@/utils/orderWideTable';
import OrderWideRow from './OrderWideRow';
import OrderWideTotals from './OrderWideTotals';

interface OrderListWideTableProps {
  orders: Order[];
  allOrders: Order[];
  loading: boolean;
  loadError: string;
  selected: string[];
  isD1Mode: boolean;
  isActiveLifecycle: boolean;
  density: WideDensity;
  hiddenColumns: readonly WideOptionalColumnKey[];
  sort: WideSortState;
  mismatchedIds: ReadonlySet<string>;
  batchLoading: boolean;
  updatingFields: ReadonlyMap<string, InlineUpdatingField>;
  liveAnnouncement: string;
  getUnresolvedState: (orderId: string) => UnresolvedInlineState;
  onSortChange: (key: WideSortKey) => void;
  onSelectAll: (checked: boolean) => void;
  onSelectOrder: (orderId: string, checked: boolean) => void;
  onOpenDetail: (order: Order) => void;
  onDeleteOrder: (orderId: string) => void;
  onStatusChange: (order: Order, nextStatus: OrderStatus, onCancelConfirm?: () => void) => void;
  onPaymentChange: (order: Order, nextPayment: Exclude<PaymentStatus, ''>) => void;
  onRetryUnresolved: (order: Order) => void;
}

const SORTABLE_COLUMNS: Readonly<Partial<Record<WideOptionalColumnKey, WideSortKey>>> = {
  dueDate: 'dueDate',
  deliveryMethod: 'deliveryMethod',
  total: 'total',
  status: 'status',
};

const OrderListWideTable: React.FC<OrderListWideTableProps> = ({
  orders,
  allOrders,
  loading,
  loadError,
  selected,
  isD1Mode,
  isActiveLifecycle,
  density,
  hiddenColumns,
  sort,
  mismatchedIds,
  batchLoading,
  updatingFields,
  liveAnnouncement,
  getUnresolvedState,
  onSortChange,
  onSelectAll,
  onSelectOrder,
  onOpenDetail,
  onDeleteOrder,
  onStatusChange,
  onPaymentChange,
  onRetryUnresolved,
}) => {
  const { toast } = useToast();
  const hiddenSet = useMemo(() => new Set(hiddenColumns), [hiddenColumns]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const duplicatePhoneCounts = useMemo(() => buildDuplicatePhoneCounts(allOrders), [allOrders]);
  const totals = useMemo(() => computeWideTotals(allOrders, mismatchedIds), [allOrders, mismatchedIds]);

  const visibleOptionalColumns = useMemo(
    () => WIDE_OPTIONAL_COLUMNS.filter((col) => !hiddenSet.has(col.key)),
    [hiddenSet]
  );
  const hasNoOptionalColumns = visibleOptionalColumns.length === 0;
  const totalColCount = Math.max(4, 3 + visibleOptionalColumns.length);

  const handleCopyText = useCallback(
    async (label: string, text: string) => {
      try {
        if (!navigator.clipboard?.writeText) {
          throw new Error('CLIPBOARD_UNAVAILABLE');
        }
        await navigator.clipboard.writeText(text);
        toast({ title: '已複製', description: `${label}已複製到剪貼簿` });
      } catch {
        toast({
          title: '無法自動複製',
          description: `請直接反白選取${label}手動複製`,
          variant: 'destructive',
        });
      }
    },
    [toast]
  );

  const getAriaSort = (key: WideSortKey): 'ascending' | 'descending' | 'none' | undefined => {
    if (!isActiveLifecycle) return undefined;
    if (sort.key !== key) return 'none';
    return sort.dir === 'asc' ? 'ascending' : 'descending';
  };

  const renderSortIcon = (key: WideSortKey) => {
    if (sort.key !== key) return <ArrowUpDown className="h-3 w-3 opacity-50" />;
    return sort.dir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />;
  };

  const renderHeaderContent = (label: string, sortKey?: WideSortKey, alignRight?: boolean) => {
    if (!sortKey || !isActiveLifecycle) {
      return <span>{label}</span>;
    }
    return (
      <button
        type="button"
        onClick={() => onSortChange(sortKey)}
        className={cn(
          'inline-flex items-center gap-1 font-semibold text-foreground hover:text-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring rounded px-0.5',
          alignRight && 'ml-auto flex-row-reverse'
        )}
      >
        <span>{label}</span>
        {renderSortIcon(sortKey)}
      </button>
    );
  };

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite">
        {liveAnnouncement}
      </div>
      <div
        tabIndex={0}
        role="region"
        aria-label="訂單寬表檢視"
        className="max-h-[calc(100dvh-16rem)] overflow-auto focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
      <table className="w-max min-w-full border-separate border-spacing-0 text-sm">
        <thead className="sticky top-0 z-15 bg-muted text-xs text-muted-foreground">
          <tr className="text-left">
            {/* 1. 勾選框（交叉角 z-20） */}
            <th className="sticky left-0 top-0 z-20 w-[44px] min-w-[44px] max-w-[44px] border-b border-r border-border bg-muted px-2 py-2.5 text-center font-semibold">
              <div className="flex items-center justify-center">
                <Checkbox
                  checked={orders.length > 0 && orders.every((order) => selectedSet.has(order.id))}
                  onCheckedChange={(checked) => onSelectAll(!!checked)}
                  aria-label="全選本頁訂單"
                  className="border-input"
                />
              </div>
            </th>

            {/* 2. 訂單編號（交叉角 z-20） */}
            <th
              aria-sort={getAriaSort('orderNumber')}
              className="sticky left-[44px] top-0 z-20 w-[128px] min-w-[128px] max-w-[128px] border-b border-r border-border bg-muted px-2.5 py-2.5 font-semibold whitespace-nowrap"
            >
              {renderHeaderContent('訂單編號', 'orderNumber')}
            </th>

            {/* 3. 客戶姓名（xl 交叉角 z-20） */}
            <th className="sticky top-0 z-15 w-[144px] min-w-[144px] max-w-[144px] border-b border-r border-border bg-muted px-2.5 py-2.5 font-semibold whitespace-nowrap xl:left-[172px] xl:z-20">
              客戶姓名
            </th>

            {/* 4–16. 可切換欄位（全數隱藏時補 1 填充表頭以對齊 tfoot 合計區） */}
            {hasNoOptionalColumns ? (
              <th className="sticky top-0 z-15 min-w-[320px] border-b border-border bg-muted px-2.5 py-2.5 font-normal text-muted-foreground">
                （已隱藏全部可選欄位）
              </th>
            ) : (
              visibleOptionalColumns.map((col, idx) => {
                const sortKey = SORTABLE_COLUMNS[col.key];
                const isLast = idx === visibleOptionalColumns.length - 1;
                const alignRight = col.key === 'total';
                return (
                  <th
                    key={col.key}
                    aria-sort={sortKey ? getAriaSort(sortKey) : undefined}
                    className={cn(
                      'sticky top-0 z-15 border-b border-border bg-muted px-2.5 py-2.5 font-semibold whitespace-nowrap',
                      !isLast && 'border-r',
                      alignRight && 'text-right'
                    )}
                  >
                    {renderHeaderContent(col.label, sortKey, alignRight)}
                  </th>
                );
              })
            )}
          </tr>
        </thead>

        <tbody className="bg-card">
          {loading ? (
            <tr>
              <td colSpan={totalColCount} className="p-8 text-center text-muted-foreground">
                <div className="flex items-center justify-center gap-2">
                  <div className="h-5 w-5 animate-spin rounded-full border-b-2 border-muted-foreground" />
                  載入中...
                </div>
              </td>
            </tr>
          ) : orders.length === 0 && loadError ? (
            <tr>
              <td colSpan={totalColCount} className="p-8 text-center text-destructive">
                訂單清單無法載入，請重新讀取。
              </td>
            </tr>
          ) : orders.length === 0 ? (
            <tr>
              <td colSpan={totalColCount} className="p-8 text-center text-muted-foreground">
                <div className="flex flex-col items-center gap-2">
                  <ClipboardList className="h-8 w-8 text-muted-foreground/60" />
                  <span>無訂單資料</span>
                </div>
              </td>
            </tr>
          ) : (
            orders.map((order, index) => {
              const normalized = canonicalizePhone(order.customer.phone);
              const isDuplicatePhone =
                normalized !== null && (duplicatePhoneCounts.get(normalized) ?? 0) > 1;
              const unresolvedState = getUnresolvedState(order.id);
              return (
                <OrderWideRow
                  key={order.id}
                  order={order}
                  index={index}
                  selected={selectedSet.has(order.id)}
                  isDuplicatePhone={isDuplicatePhone}
                  isMismatched={mismatchedIds.has(order.id)}
                  isD1Mode={isD1Mode}
                  density={density}
                  hiddenSet={hiddenSet}
                  hasNoOptionalColumns={hasNoOptionalColumns}
                  updatingField={updatingFields.get(order.id)}
                  batchLoading={batchLoading}
                  unresolved={unresolvedState.unresolved}
                  canRetryUnresolved={unresolvedState.canRetry}
                  onSelectOrder={onSelectOrder}
                  onOpenDetail={onOpenDetail}
                  onDeleteOrder={onDeleteOrder}
                  onCopyText={handleCopyText}
                  onStatusChange={onStatusChange}
                  onPaymentChange={onPaymentChange}
                  onRetryUnresolved={onRetryUnresolved}
                />
              );
            })
          )}
        </tbody>

        {!loading && allOrders.length > 0 && (
          <OrderWideTotals
            totals={totals}
            visibleOptionalColCount={visibleOptionalColumns.length}
            isD1Mode={isD1Mode}
            isActiveLifecycle={isActiveLifecycle}
            totalLoadedCount={allOrders.length}
          />
        )}
      </table>
      </div>
    </>
  );
};

export default OrderListWideTable;
