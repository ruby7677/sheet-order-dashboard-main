import React, { useMemo } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import StatusBadge from './StatusBadge';
import PaymentStatusBadge from './PaymentStatusBadge';
import { UnresolvedRecoveryControls } from './OrderWideInlineCells';
import { buildDuplicatePhoneCounts, canonicalizePhone } from '@/services/orderService';
import { hasPendingOperation } from '@/services/orderMutations';
import { Order } from '@/types/order';
import type { InlineUpdatingField, UnresolvedInlineState } from '@/hooks/useOrderInlineMutation';
import { Trash, AlertTriangle, ClipboardList, Truck, StickyNote } from 'lucide-react';
import { cn } from '@/lib/utils';

interface OrderListTableProps {
  orders: Order[];
  allOrders: Order[];
  loading: boolean;
  loadError: string;
  selected: string[];
  isD1Mode?: boolean;
  onSelectAll: (checked: boolean) => void;
  onSelectOrder: (orderId: string, checked: boolean) => void;
  onRowClick: (order: Order) => void;
  onDeleteOrder: (orderId: string) => void;
  batchLoading?: boolean;
  updatingFields?: ReadonlyMap<string, InlineUpdatingField>;
  getUnresolvedState?: (orderId: string) => UnresolvedInlineState;
  onRetryUnresolved?: (order: Order) => void;
}

const formatDeliveryShort = (method?: string): string => {
  if (!method) return '未指定';
  if (method.includes('7-11')) return '7-11';
  if (method.includes('宅配')) return '宅配';
  if (method.includes('自取') || method.includes('門市取貨')) return '自取';
  return method;
};

/**
 * 平板（768–1279px）自動收斂為精簡 6 欄（零橫滑、不裁切狀態欄），
 * 寬桌面（>=1280px）展開完整 10 欄；每列支援鍵盤 Enter／Space 開啟詳情。
 */
const OrderListTable: React.FC<OrderListTableProps> = ({
  orders,
  allOrders,
  loading,
  loadError,
  selected,
  isD1Mode = false,
  onSelectAll,
  onSelectOrder,
  onRowClick,
  onDeleteOrder,
  batchLoading = false,
  updatingFields,
  getUnresolvedState,
  onRetryUnresolved,
}) => {
  const duplicatePhoneCounts = useMemo(() => buildDuplicatePhoneCounts(allOrders), [allOrders]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-border bg-muted/60">
          <tr className="text-left text-muted-foreground">
            <th className="w-11 p-2.5 font-semibold xl:w-12 xl:p-3">
              <label className="-m-2 flex min-h-11 min-w-11 items-center justify-center">
                <Checkbox
                  checked={orders.length > 0 && orders.every((order) => selectedSet.has(order.id))}
                  onCheckedChange={(checked) => onSelectAll(!!checked)}
                  aria-label="全選本頁訂單"
                  className="border-input"
                />
              </label>
            </th>
            <th className="w-24 p-2.5 font-semibold xl:w-20 xl:p-3 xl:text-center">
              <span className="text-xs">訂單編號</span>
              <span className="block text-[10px] font-normal xl:hidden">到貨日期</span>
            </th>
            <th className="p-2.5 font-semibold xl:w-44 xl:p-3">客戶／配送</th>
            <th className="p-2.5 font-semibold xl:w-72 xl:p-3">商品摘要</th>
            <th className="w-20 p-2.5 text-right font-semibold whitespace-nowrap xl:w-24 xl:p-3">總金額</th>
            <th className="hidden w-28 p-3 font-semibold whitespace-nowrap xl:table-cell">到貨日期</th>
            <th className="hidden w-36 p-3 font-semibold xl:table-cell">備註</th>
            <th className="w-28 p-2.5 font-semibold whitespace-nowrap xl:p-3">
              <span>訂單狀態</span>
              <span className="block text-[10px] font-normal xl:hidden">款項狀態</span>
            </th>
            <th className="hidden w-24 p-3 font-semibold whitespace-nowrap xl:table-cell">款項狀態</th>
            {!isD1Mode && <th className="w-12 p-2 text-center font-semibold xl:w-16 xl:p-3">操作</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-border bg-card">
          {loading ? (
            <tr>
              <td colSpan={10} className="p-8 text-center text-muted-foreground">
                <div className="flex items-center justify-center gap-2">
                  <div className="h-5 w-5 animate-spin rounded-full border-b-2 border-muted-foreground" />
                  載入中...
                </div>
              </td>
            </tr>
          ) : orders.length === 0 && loadError ? (
            <tr>
              <td colSpan={10} className="p-8 text-center text-destructive">
                訂單清單無法載入，請重新讀取。
              </td>
            </tr>
          ) : orders.length === 0 ? (
            <tr>
              <td colSpan={10} className="p-8 text-center text-muted-foreground">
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
              const unresolvedState: UnresolvedInlineState = getUnresolvedState
                ? getUnresolvedState(order.id)
                : { unresolved: hasPendingOperation(order.id), canRetry: false };
              const isRowUpdating = Boolean(updatingFields?.has(order.id));

              return (
                <tr
                  key={order.id}
                  tabIndex={0}
                  aria-label={`查看訂單 ${order.orderNumber}，${order.customer.name}`}
                  className={cn(
                    'group cursor-pointer transition-colors duration-150',
                    'hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                    selectedSet.has(order.id)
                      ? 'bg-primary/10'
                      : index % 2 === 0
                        ? 'bg-card'
                        : 'bg-muted/20'
                  )}
                  onClick={() => onRowClick(order)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      onRowClick(order);
                    }
                  }}
                >
                  <td className="p-2.5 xl:p-3" onClick={(e) => e.stopPropagation()}>
                    <label className="-m-2 flex min-h-11 min-w-11 items-center justify-center">
                      <Checkbox
                        checked={selectedSet.has(order.id)}
                        onCheckedChange={(checked) => onSelectOrder(order.id, !!checked)}
                        aria-label={`選擇訂單 ${order.orderNumber}`}
                        className="border-input data-[state=checked]:border-primary data-[state=checked]:bg-primary"
                      />
                    </label>
                  </td>

                  {/* 編號（平板併入到貨日） */}
                  <td className="p-2.5 xl:p-3 xl:text-center">
                    <span className="inline-block whitespace-nowrap rounded bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                      {order.orderNumber}
                    </span>
                    {order.order_type === 'reship' && (
                      <Badge variant="secondary" className="mt-1 block w-fit px-1.5 py-0 text-[10px] xl:mx-auto">
                        補寄
                      </Badge>
                    )}
                    {order.lifecycle_state === 'archived' && (
                      <Badge variant="outline" className="mt-1 block w-fit px-1.5 py-0 text-[10px] xl:mx-auto">
                        已封存
                      </Badge>
                    )}
                    {order.dueDate && (
                      <div className="mt-1 whitespace-nowrap text-[11px] text-muted-foreground tabular-nums xl:hidden">
                        {order.dueDate}
                      </div>
                    )}
                  </td>

                  {/* 客戶＋電話＋配送標籤 */}
                  <td className="max-w-[180px] p-2.5 xl:p-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-foreground break-words">
                          {order.customer.name}
                        </span>
                        <Badge
                          variant="outline"
                          className="h-5 gap-0.5 px-1.5 text-[10px] font-medium"
                        >
                          <Truck className="h-2.5 w-2.5" />
                          {formatDeliveryShort(order.deliveryMethod)}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="break-all font-mono text-xs text-muted-foreground">
                          {order.customer.phone}
                        </span>
                        {isDuplicatePhone && (
                          <span role="img" aria-label="重複電話號碼" title="重複電話號碼" className="inline-flex text-destructive">
                            <AlertTriangle className="h-3 w-3 flex-shrink-0" />
                          </span>
                        )}
                      </div>
                    </div>
                  </td>

                  {/* 商品摘要（平板併入 1 行備註摘要） */}
                  <td className="max-w-[260px] p-2.5 xl:max-w-[320px] xl:p-3">
                    <div className="line-clamp-2 whitespace-pre-line break-words text-sm text-foreground">
                      {order.items.map((item) => `${item.product} x${item.quantity}`).join('、')}
                    </div>
                    {order.notes && (
                      <div className="mt-1 flex items-center gap-1 text-xs text-amber-800 dark:text-amber-300 xl:hidden">
                        <StickyNote className="h-3 w-3 shrink-0" />
                        <span className="line-clamp-1 break-all">{order.notes}</span>
                      </div>
                    )}
                  </td>

                  {/* 總金額 */}
                  <td className="p-2.5 text-right whitespace-nowrap xl:p-3">
                    <span className="font-semibold text-foreground tabular-nums">
                      NT$ {order.total}
                    </span>
                  </td>

                  {/* 寬桌面獨立到貨日 */}
                  <td className="hidden p-3 whitespace-nowrap xl:table-cell">
                    <span className="whitespace-nowrap text-sm text-foreground tabular-nums">
                      {order.dueDate}
                    </span>
                  </td>

                  {/* 寬桌面獨立備註 */}
                  <td className="hidden max-w-[160px] p-3 xl:table-cell">
                    <div className="line-clamp-2 whitespace-pre-line break-words text-sm text-muted-foreground">
                      {order.notes || <span className="italic opacity-70">無備註</span>}
                    </div>
                  </td>

                  {/* 訂單狀態（平板併入款項狀態雙膠囊；待確認操作提供就地復原入口且不誤觸開窗） */}
                  <td className="p-2.5 xl:p-3">
                    <div className="flex flex-col items-start gap-1">
                      <StatusBadge status={order.status} />
                      {unresolvedState.unresolved && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          <UnresolvedRecoveryControls
                            order={order}
                            isRetrying={isRowUpdating}
                            batchLoading={batchLoading}
                            canRetry={Boolean(unresolvedState.canRetry && onRetryUnresolved)}
                            onRetry={(target) => onRetryUnresolved?.(target)}
                          />
                        </div>
                      )}
                      <div className="xl:hidden">
                        <PaymentStatusBadge status={order.paymentStatus} />
                      </div>
                    </div>
                  </td>

                  {/* 寬桌面獨立款項狀態 */}
                  <td className="hidden p-3 xl:table-cell">
                    <PaymentStatusBadge status={order.paymentStatus} />
                  </td>

                  {/* 操作（D1 模式停用物理刪單，改從詳情／批次工具列封存） */}
                  {!isD1Mode && (
                    <td className="p-2 text-center xl:p-3" onClick={(e) => e.stopPropagation()}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-11 w-11 text-muted-foreground opacity-100 transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100 xl:opacity-50 xl:group-hover:opacity-100"
                        onClick={() => onDeleteOrder(order.id)}
                        aria-label={`刪除訂單 ${order.orderNumber}`}
                      >
                        <Trash className="h-4 w-4" />
                      </Button>
                    </td>
                  )}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
};

export default OrderListTable;
