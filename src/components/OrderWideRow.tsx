import React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  OrderWidePaymentCell,
  OrderWideStatusCell,
  UnresolvedRecoveryControls,
} from './OrderWideInlineCells';
import { AlertTriangle, Copy, ExternalLink, Trash } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Order, OrderStatus, PaymentStatus } from '@/types/order';
import type { InlineUpdatingField } from '@/hooks/useOrderInlineMutation';
import {
  formatDeliveryShort,
  formatWideAddress,
  getWideNotesInfo,
  type WideDensity,
  type WideOptionalColumnKey,
} from '@/utils/orderWideTable';

interface OrderWideRowProps {
  order: Order;
  index: number;
  selected: boolean;
  isDuplicatePhone: boolean;
  isMismatched: boolean;
  isD1Mode: boolean;
  density: WideDensity;
  hiddenSet: ReadonlySet<WideOptionalColumnKey>;
  hasNoOptionalColumns?: boolean;
  updatingField?: InlineUpdatingField;
  batchLoading: boolean;
  unresolved: boolean;
  canRetryUnresolved: boolean;
  onSelectOrder: (orderId: string, checked: boolean) => void;
  onOpenDetail: (order: Order) => void;
  onDeleteOrder: (orderId: string) => void;
  onCopyText: (label: string, text: string) => void;
  onStatusChange: (order: Order, nextStatus: OrderStatus, onCancelConfirm?: () => void) => void;
  onPaymentChange: (order: Order, nextPayment: Exclude<PaymentStatus, ''>) => void;
  onRetryUnresolved: (order: Order) => void;
}

const OrderWideRow: React.FC<OrderWideRowProps> = React.memo(
  ({
    order,
    index,
    selected,
    isDuplicatePhone,
    isMismatched,
    isD1Mode,
    density,
    hiddenSet,
    hasNoOptionalColumns = false,
    updatingField,
    batchLoading,
    unresolved,
    canRetryUnresolved,
    onSelectOrder,
    onOpenDetail,
    onDeleteOrder,
    onCopyText,
    onStatusChange,
    onPaymentChange,
    onRetryUnresolved,
  }) => {
    const isUpdating = updatingField !== undefined;
    const statusHidden = hiddenSet.has('status');
    const paymentHidden = hiddenSet.has('paymentStatus');
    const cellPad = density === 'compact' ? 'px-2.5 py-1.5' : 'px-3 py-2.5';
    const rowBg = selected
      ? 'bg-sky-50 dark:bg-slate-800'
      : index % 2 === 0
        ? 'bg-card'
        : 'bg-slate-50 dark:bg-slate-900';
    const stickyBg = cn(
      rowBg,
      'group-hover:bg-slate-100 dark:group-hover:bg-slate-800'
    );

    const addrInfo = formatWideAddress(order);
    const notesInfo = getWideNotesInfo(order);
    const hasShipping = typeof order.shipping_cents === 'number' && order.shipping_cents > 0;
    const hasAdjustment = typeof order.adjustment_cents === 'number' && order.adjustment_cents !== 0;

    return (
      <tr className={cn('group text-xs transition-colors', rowBg, 'hover:bg-slate-100 dark:hover:bg-slate-800')}>
        {/* 1. 勾選框（固定左凍結 44px，比照標準表提供 44px 觸控區） */}
        <td
          className={cn(
            'sticky left-0 z-10 w-[44px] min-w-[44px] max-w-[44px] border-b border-r border-border text-center align-top',
            cellPad,
            stickyBg
          )}
        >
          <label className="-mx-2.5 -my-1.5 flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
            <Checkbox
              checked={selected}
              onCheckedChange={(checked) => onSelectOrder(order.id, !!checked)}
              aria-label={`選擇訂單 ${order.orderNumber}`}
              className="border-input data-[state=checked]:border-primary data-[state=checked]:bg-primary"
            />
          </label>
        </td>

        {/* 2. 訂單編號（固定左凍結 128px；編號獨占首行避免 15 碼被截斷，按鈕與徽章置於次行） */}
        <td
          className={cn(
            'sticky left-[44px] z-10 w-[128px] min-w-[128px] max-w-[128px] overflow-hidden border-b border-r border-border align-top',
            cellPad,
            stickyBg
          )}
        >
          <button
            type="button"
            disabled={isUpdating}
            title={order.orderNumber}
            onClick={() => onOpenDetail(order)}
            aria-label={`查看訂單 ${order.orderNumber} 詳情`}
            className="block w-full break-all rounded bg-muted px-1 py-0.5 text-left font-mono text-[11px] leading-tight font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          >
            {order.orderNumber}
          </button>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={isUpdating}
              className="h-6 w-6 text-muted-foreground hover:text-foreground"
              onClick={() => onOpenDetail(order)}
              aria-label={`開啟訂單 ${order.orderNumber} 詳情視窗`}
              title="開啟詳情"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </Button>
            {!isD1Mode && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={isUpdating || unresolved || batchLoading}
                className="h-6 w-6 text-muted-foreground hover:text-destructive"
                onClick={() => onDeleteOrder(order.id)}
                aria-label={`刪除訂單 ${order.orderNumber}`}
                title="刪除訂單"
              >
                <Trash className="h-3.5 w-3.5" />
              </Button>
            )}
            {order.order_type === 'reship' && (
              <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                補寄
              </Badge>
            )}
            {order.lifecycle_state === 'archived' && (
              <Badge variant="outline" className="h-4 px-1 text-[10px]">
                已封存
              </Badge>
            )}
            {isMismatched && (
              <Badge
                variant="outline"
                className="h-4 border-amber-400 bg-amber-50 px-1 text-[10px] text-amber-900 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200"
              >
                不符篩選
              </Badge>
            )}
          </div>
          {unresolved && statusHidden && paymentHidden && (
            <UnresolvedRecoveryControls
              order={order}
              isRetrying={isUpdating}
              batchLoading={batchLoading}
              canRetry={canRetryUnresolved}
              onRetry={onRetryUnresolved}
            />
          )}
        </td>

        {/* 3. 客戶姓名（xl 左凍結 144px；768–1279px 不凍結） */}
        <td
          className={cn(
            'w-[144px] min-w-[144px] max-w-[144px] overflow-hidden border-b border-r border-border align-top xl:sticky xl:left-[172px] xl:z-10',
            cellPad,
            stickyBg
          )}
        >
          <div className="flex items-start gap-1">
            <span className="break-words font-medium text-foreground">{order.customer.name}</span>
            {isDuplicatePhone && (
              <span
                role="img"
                aria-label="重複電話號碼"
                title="重複電話號碼"
                className="mt-0.5 inline-flex shrink-0 text-destructive"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
              </span>
            )}
          </div>
        </td>

        {/* 4. 到貨日／時段 */}
        {!hiddenSet.has('dueDate') && (
          <td className={cn('min-w-[116px] whitespace-nowrap border-b border-r border-border align-top', cellPad)}>
            {order.dueDate ? (
              <div className="font-medium text-foreground tabular-nums">{order.dueDate}</div>
            ) : (
              <span className="inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-950/80 dark:text-amber-200">
                未定
              </span>
            )}
            {order.deliveryTime && (
              <div className="mt-0.5 text-[11px] text-muted-foreground">{order.deliveryTime}</div>
            )}
            {!order.dueDate && order.legacy_due_date_raw && (
              <div className="mt-0.5 max-w-[140px] whitespace-normal break-words text-[11px] text-amber-800 dark:text-amber-300">
                原：{order.legacy_due_date_raw}
              </div>
            )}
          </td>
        )}

        {/* 5. 電話 */}
        {!hiddenSet.has('phone') && (
          <td className={cn('min-w-[128px] whitespace-nowrap border-b border-r border-border align-top', cellPad)}>
            <div className="flex items-center justify-between gap-1">
              <span className="font-mono text-foreground">{order.customer.phone || '—'}</span>
              {order.customer.phone && (
                <button
                  type="button"
                  onClick={() => onCopyText(`訂單 ${order.orderNumber} 電話`, order.customer.phone)}
                  aria-label={`複製訂單 ${order.orderNumber} 電話`}
                  title="複製電話"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring xl:opacity-60 xl:group-hover:opacity-100"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </td>
        )}

        {/* 6. 配送方式 */}
        {!hiddenSet.has('deliveryMethod') && (
          <td className={cn('min-w-[80px] whitespace-nowrap border-b border-r border-border align-top', cellPad)}>
            <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-medium">
              {formatDeliveryShort(order.deliveryMethod)}
            </Badge>
          </td>
        )}

        {/* 7. 地址／門市 */}
        {!hiddenSet.has('address') && (
          <td className={cn('min-w-[220px] max-w-[300px] border-b border-r border-border align-top', cellPad)}>
            <div className="flex items-start justify-between gap-1.5">
              <div className="min-w-0 space-y-0.5 break-words text-foreground">
                {addrInfo.isCvs && (addrInfo.storeId || addrInfo.storeName) && (
                  <div className="flex flex-wrap items-center gap-1">
                    {addrInfo.storeId && (
                      <span className="rounded bg-sky-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sky-900 dark:bg-sky-950 dark:text-sky-200">
                        {addrInfo.storeId}
                      </span>
                    )}
                    {addrInfo.storeName && <span className="font-medium">{addrInfo.storeName}</span>}
                  </div>
                )}
                {addrInfo.address ? (
                  <div className="text-muted-foreground">{addrInfo.address}</div>
                ) : (
                  !addrInfo.storeId && !addrInfo.storeName && <span className="text-muted-foreground">—</span>
                )}
              </div>
              {addrInfo.copyText && (
                <button
                  type="button"
                  onClick={() => onCopyText(`訂單 ${order.orderNumber} 地址`, addrInfo.copyText)}
                  aria-label={`複製訂單 ${order.orderNumber} 地址`}
                  title="複製地址／門市"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring xl:opacity-60 xl:group-hover:opacity-100"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </td>
        )}

        {/* 8. 訂購商品明細 */}
        {!hiddenSet.has('items') && (
          <td className={cn('min-w-[210px] max-w-[300px] border-b border-r border-border align-top', cellPad)}>
            {order.legacy_unparsed === true ? (
              <div className="space-y-1">
                <Badge
                  variant="outline"
                  className="h-4 border-amber-400 bg-amber-50 px-1.5 text-[10px] text-amber-900 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200"
                >
                  需人工核對
                </Badge>
                <div className="whitespace-pre-wrap break-words text-foreground">
                  {order.raw_items_summary || '（無原始摘要）'}
                </div>
              </div>
            ) : order.items.length > 0 ? (
              <ul className="space-y-0.5 text-foreground">
                {order.items.map((item, idx) => (
                  <li key={`${item.product}-${idx}`} className="flex justify-between gap-2">
                    <span className="break-words">{item.product}</span>
                    <span className="shrink-0 font-medium tabular-nums">× {item.quantity}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </td>
        )}

        {/* 9. 總金額（amount_state === 'unknown' 絕不讀 order.total） */}
        {!hiddenSet.has('total') && (
          <td
            className={cn(
              'min-w-[104px] whitespace-nowrap border-b border-r border-border text-right align-top tabular-nums',
              cellPad
            )}
          >
            {order.amount_state === 'unknown' ? (
              <span className="inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-950/80 dark:text-amber-200">
                金額不明
              </span>
            ) : order.order_type === 'reship' ? (
              <span className="font-semibold text-foreground">NT$ 0（補寄）</span>
            ) : (
              <div className="space-y-0.5">
                <div className="font-semibold text-foreground">
                  NT$ {order.total.toLocaleString('zh-TW')}
                </div>
                {order.amount_state === 'total_only' && (
                  <Badge variant="outline" className="h-4 px-1 text-[10px]">
                    待核價
                  </Badge>
                )}
                {(hasShipping || hasAdjustment) && (
                  <div className="text-[10px] text-muted-foreground">
                    {hasShipping && `含運 ${Math.round(order.shipping_cents! / 100)}`}
                    {hasShipping && hasAdjustment && '・'}
                    {hasAdjustment &&
                      `調價 ${order.adjustment_cents! > 0 ? '+' : ''}${Math.round(order.adjustment_cents! / 100)}`}
                  </div>
                )}
              </div>
            )}
          </td>
        )}

        {/* 10. 付款方式 */}
        {!hiddenSet.has('paymentMethod') && (
          <td className={cn('min-w-[88px] whitespace-nowrap border-b border-r border-border align-top text-foreground', cellPad)}>
            {order.paymentMethod || <span className="text-muted-foreground">—</span>}
          </td>
        )}

        {/* 11. 訂單狀態（Phase 4B 行內快切＋結果待確認重試） */}
        {!statusHidden && (
          <td className={cn('min-w-[120px] whitespace-nowrap border-b border-r border-border align-top', cellPad)}>
            <OrderWideStatusCell
              order={order}
              isRowUpdating={isUpdating}
              isFieldUpdating={updatingField === 'status'}
              batchLoading={batchLoading}
              unresolved={unresolved}
              canRetryUnresolved={canRetryUnresolved}
              onStatusChange={onStatusChange}
              onRetryUnresolved={onRetryUnresolved}
            />
          </td>
        )}

        {/* 12. 款項狀態（Phase 4B 行內快切；若狀態欄隱藏則由此提供復原入口） */}
        {!paymentHidden && (
          <td className={cn('min-w-[96px] whitespace-nowrap border-b border-r border-border align-top', cellPad)}>
            <OrderWidePaymentCell
              order={order}
              isRowUpdating={isUpdating}
              isFieldUpdating={updatingField === 'payment'}
              batchLoading={batchLoading}
              unresolved={unresolved}
              canRetryUnresolved={canRetryUnresolved}
              showUnresolvedRecovery={statusHidden}
              onPaymentChange={onPaymentChange}
              onRetryUnresolved={onRetryUnresolved}
            />
          </td>
        )}

        {/* 13. 客戶備註 */}
        {!hiddenSet.has('customerNote') && (
          <td className={cn('min-w-[160px] max-w-[240px] border-b border-r border-border align-top', cellPad)}>
            {notesInfo.customerNote ? (
              <div className="space-y-0.5">
                {notesInfo.isImportedFallback && (
                  <Badge variant="outline" className="h-4 px-1 text-[10px]">
                    匯入原備註
                  </Badge>
                )}
                <div className="whitespace-pre-wrap break-words text-foreground">
                  {notesInfo.customerNote}
                </div>
              </div>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </td>
        )}

        {/* 14. 內部備註（客戶備註欄隱藏時不顯示「同左」，改顯示原文） */}
        {!hiddenSet.has('adminNote') && (
          <td className={cn('min-w-[150px] max-w-[220px] border-b border-r border-border align-top', cellPad)}>
            {notesInfo.adminSameAsLeft && !hiddenSet.has('customerNote') ? (
              <span className="italic text-muted-foreground">同左</span>
            ) : notesInfo.adminNote ? (
              <div className="space-y-0.5">
                <span className="inline-block rounded bg-amber-100 px-1 py-0 text-[10px] font-medium text-amber-900 dark:bg-amber-950/80 dark:text-amber-200">
                  內部
                </span>
                <div className="whitespace-pre-wrap break-words text-foreground">
                  {notesInfo.adminNote}
                </div>
              </div>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </td>
        )}

        {/* 15. 聯絡／社群（預設隱藏） */}
        {!hiddenSet.has('contact') && (
          <td className={cn('min-w-[130px] max-w-[180px] border-b border-r border-border align-top', cellPad)}>
            {order.contact_method || order.social_account ? (
              <div className="space-y-0.5 break-words">
                {order.contact_method && <div className="font-medium">{order.contact_method}</div>}
                {order.social_account && (
                  <div className="text-muted-foreground">{order.social_account}</div>
                )}
              </div>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </td>
        )}

        {/* 16. 下單時間（預設隱藏；後端已轉台北時間，不重轉時區） */}
        {!hiddenSet.has('createdAt') && (
          <td className={cn('min-w-[144px] whitespace-nowrap border-b border-border align-top font-mono text-muted-foreground tabular-nums', cellPad)}>
            {order.created_at_precision === 'unknown' || !order.createdAt ? '—' : order.createdAt}
          </td>
        )}

        {/* 所有可選欄皆隱藏時補齊第 4 欄，與 tfoot 合計區對齊 */}
        {hasNoOptionalColumns && (
          <td className="min-w-[320px] border-b border-border" aria-hidden="true" />
        )}
      </tr>
    );
  }
);

OrderWideRow.displayName = 'OrderWideRow';

export default OrderWideRow;
