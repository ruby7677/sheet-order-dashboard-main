import { useOrderChangeConfirmation } from '@/hooks/useOrderChangeConfirmation';
import React, { useMemo, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import StatusBadge from './StatusBadge';
import PaymentStatusBadge from './PaymentStatusBadge';
import { AlertTriangle, ChevronDown, ClipboardList, Phone, StickyNote, Truck } from 'lucide-react';
import { Order, OrderItem, PaymentStatus } from '@/types/order';
import {
  buildDuplicatePhoneCounts,
  canonicalizePhone,
  updateOrderPaymentStatus,
  updateOrderStatus,
} from '@/services/orderService';
import { useToast } from '@/hooks/use-toast';
import { hasPendingOperation } from '@/services/orderMutations';
import { getQuickEditPolicy } from '@/utils/orderWideTable';
import type { InlineUpdatingField, UnresolvedInlineState } from '@/hooks/useOrderInlineMutation';

type OrderStatusOption = '訂單確認中' | '已抄單' | '已出貨' | '取消訂單';
const ORDER_STATUS_OPTIONS: OrderStatusOption[] = ['訂單確認中', '已抄單', '已出貨', '取消訂單'];
const PAYMENT_STATUS_OPTIONS: Exclude<PaymentStatus, ''>[] = ['未收費', '已收費', '待轉帳', '未全款', '特殊'];

export interface OrderListMobileProps {
  allOrders: Order[];
  duplicateSource?: Order[];
  loading: boolean;
  selected: string[];
  onToggleSelect: (orderId: string, checked: boolean) => void;
  onSelectAll: (checked: boolean) => void;
  onOrderClick: (
    order: Order,
    updateOrderInList: (
      orderId: string,
      newStatus?: OrderStatusOption,
      newPaymentStatus?: PaymentStatus,
      newItems?: OrderItem[],
      newTotal?: number,
      newRevision?: string | number
    ) => void
  ) => void;
  onDeleteOrder?: (orderId: string) => void;
  onOrdersChange?: () => void;
  updateOrderInList: (
    orderId: string,
    newStatus?: OrderStatusOption,
    newPaymentStatus?: PaymentStatus,
    newItems?: OrderItem[],
    newTotal?: number,
    newRevision?: string | number
  ) => void;
  getUnresolvedState?: (orderId: string) => UnresolvedInlineState;
  onRetryUnresolved?: (order: Order) => void;
  updatingFields?: ReadonlyMap<string, InlineUpdatingField>;
}

const formatDeliveryShort = (method?: string): string => {
  if (!method) return '未指定';
  if (method.includes('7-11')) return '7-11';
  if (method.includes('宅配')) return '宅配';
  if (method.includes('自取') || method.includes('門市取貨')) return '自取';
  return method;
};

/**
 * 行動版訂單卡片清單（現場副駕駛版）：
 * - 直接呈現配送方式、1 行備註摘要、可撥打電話
 * - 點擊狀態／款項膠囊可於底部 Sheet 就地切換（2 步完成改單）
 * - 移除卡片右上角刪除鈕防滑動誤刪，且自然流式渲染本頁 20 筆免高度裁切
 */
const OrderListMobile: React.FC<OrderListMobileProps> = ({
  allOrders,
  duplicateSource,
  loading,
  selected,
  onToggleSelect,
  onSelectAll,
  onOrderClick,
  onOrdersChange,
  updateOrderInList,
  getUnresolvedState,
  onRetryUnresolved,
  updatingFields,
}) => {
  const { toast } = useToast();
  const duplicateSourceOrders = duplicateSource ?? allOrders;
  const duplicatePhoneCounts = useMemo(
    () => buildDuplicatePhoneCounts(duplicateSourceOrders),
    [duplicateSourceOrders]
  );
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const [quickEdit, setQuickEdit] = useState<{
    order: Order;
    field: 'status' | 'payment';
  } | null>(null);
  const { requestChange, confirmation } = useOrderChangeConfirmation(`訂單 ${quickEdit?.order.orderNumber}`);
  const [updatingQuick, setUpdatingQuick] = useState(false);

  const handleQuickStatusPick = async (nextStatus: OrderStatusOption) => {
    if (!quickEdit || updatingQuick) return;
    const target = quickEdit.order;
    if (target.status === nextStatus) {
      setQuickEdit(null);
      return;
    }
    setUpdatingQuick(true);
    try {
      const receipt = await updateOrderStatus(target.id, nextStatus, target.revision);
      updateOrderInList(target.id, nextStatus, undefined, undefined, undefined, receipt.revision);
      onOrdersChange?.();
      toast({
        title: '狀態已更新',
        description: `#${target.orderNumber} → ${nextStatus}`,
      });
      setQuickEdit(null);
    } catch (error) {
      toast({
        title: '更新狀態失敗',
        description: error instanceof Error ? error.message : '請稍後再試',
        variant: 'destructive',
      });
    } finally {
      setUpdatingQuick(false);
    }
  };

  const handleQuickPaymentPick = async (nextPayment: Exclude<PaymentStatus, ''>) => {
    if (!quickEdit || updatingQuick) return;
    const target = quickEdit.order;
    if (target.paymentStatus === nextPayment) {
      setQuickEdit(null);
      return;
    }
    setUpdatingQuick(true);
    try {
      const receipt = await updateOrderPaymentStatus(target.id, nextPayment, target.revision);
      updateOrderInList(target.id, undefined, nextPayment, undefined, undefined, receipt.revision);
      onOrdersChange?.();
      toast({
        title: '款項已更新',
        description: `#${target.orderNumber} → ${nextPayment}`,
      });
      setQuickEdit(null);
    } catch (error) {
      toast({
        title: '更新款項失敗',
        description: error instanceof Error ? error.message : '請稍後再試',
        variant: 'destructive',
      });
    } finally {
      setUpdatingQuick(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-3 p-3" aria-label="載入中">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-32 animate-pulse rounded-lg border bg-muted/40" />
        ))}
        <p className="text-center text-sm text-muted-foreground">載入訂單資料中...</p>
      </div>
    );
  }

  if (allOrders.length === 0) {
    return (
      <div className="p-8 text-center text-muted-foreground">
        <ClipboardList className="mx-auto mb-2 h-10 w-10 text-muted-foreground/60" />
        <p className="text-sm font-medium text-foreground">目前沒有符合條件的訂單</p>
        <p className="mt-1 text-xs text-muted-foreground">可調整上方快速篩選或搜尋條件</p>
      </div>
    );
  }

  const allCurrentPageSelected = allOrders.length > 0 && allOrders.every((order) => selectedSet.has(order.id));

  return (
    <div aria-label="訂單清單(行動版)" aria-busy={loading}>
      <div className="flex items-center justify-between border-b bg-muted/35 px-3 py-1.5">
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5">
          <Checkbox
            checked={allCurrentPageSelected}
            onCheckedChange={(checked) => onSelectAll(!!checked)}
            aria-label="全選本頁訂單"
          />
          <span className="text-sm font-medium text-foreground">全選本頁（{allOrders.length} 筆）</span>
        </label>
        <span className="text-xs text-muted-foreground">點狀態膠囊可快切</span>
      </div>

      <div className="space-y-2.5 p-2.5">
        {allOrders.map((order) => {
          const normalized = canonicalizePhone(order.customer.phone);
          const isDuplicatePhone = normalized !== null && (duplicatePhoneCounts.get(normalized) ?? 0) > 1;
          const sanitizedTel = order.customer.phone.replace(/[^\d+]/g, '');
          const unresolvedState: UnresolvedInlineState = getUnresolvedState
            ? getUnresolvedState(order.id)
            : { unresolved: hasPendingOperation(order.id), canRetry: false };
          const isRowUpdating = Boolean(updatingFields?.has(order.id));
          const quickPolicy = getQuickEditPolicy(order, unresolvedState.unresolved);

          return (
            <article
              key={order.id}
              tabIndex={0}
              aria-label={`查看訂單 ${order.orderNumber}，${order.customer.name}`}
              className="rounded-lg border bg-card p-3 shadow-sm transition-shadow active:bg-muted/20 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => onOrderClick(order, updateOrderInList)}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onOrderClick(order, updateOrderInList);
                }
              }}
              style={{ cursor: 'pointer', touchAction: 'manipulation' }}
            >
              {/* 第 1 列：勾選框＋訂單編號＋配送方式＋到貨日 */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <label
                    className="-ml-2 flex min-h-11 min-w-11 shrink-0 items-center justify-center"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Checkbox
                      checked={selectedSet.has(order.id)}
                      onCheckedChange={(c) => onToggleSelect(order.id, !!c)}
                      aria-label={`選擇訂單 ${order.orderNumber}`}
                      className="h-4 w-4"
                    />
                  </label>
                  <span className="shrink-0 rounded bg-muted px-2 py-0.5 font-mono text-xs font-medium text-foreground">
                    {order.orderNumber}
                  </span>
                  {order.order_type === 'reship' && (
                    <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-[10px]">補寄</Badge>
                  )}
                  {order.lifecycle_state === 'archived' && (
                    <Badge variant="outline" className="shrink-0 px-1.5 py-0 text-[10px]">已封存</Badge>
                  )}
                  <Badge variant="outline" className="shrink-0 gap-1 px-1.5 py-0.5 text-[11px] font-medium">
                    <Truck className="h-3 w-3" />
                    {formatDeliveryShort(order.deliveryMethod)}
                  </Badge>
                </div>

                {order.dueDate && (
                  <span className="shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
                    {order.dueDate}
                  </span>
                )}
              </div>

              {/* 第 2 列：客戶姓名＋可撥打電話＋重複警示（取消 pl-9 釋放 375px 橫向空間） */}
              <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="font-semibold text-foreground break-words">
                  {order.customer.name}
                </span>
                <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                  {sanitizedTel ? (
                    <a
                      href={`tel:${sanitizedTel}`}
                      className="inline-flex min-h-11 items-center gap-1 font-mono text-sm text-primary underline-offset-2 hover:underline"
                    >
                      <Phone className="h-3.5 w-3.5" />
                      {order.customer.phone}
                    </a>
                  ) : (
                    <span className="font-mono text-sm text-muted-foreground">{order.customer.phone}</span>
                  )}
                  {isDuplicatePhone && (
                    <span role="img" aria-label="重複電話號碼" title="重複電話號碼" className="inline-flex items-center text-destructive">
                      <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" />
                    </span>
                  )}
                </div>
              </div>

              {/* 第 3 列：商品摘要＋備註摘要 */}
              <div className="mt-1.5 space-y-1.5">
                <p className="line-clamp-2 break-words text-sm text-foreground/90">
                  {order.items.length > 0
                    ? order.items.map((item) => `${item.product} ×${item.quantity}`).join('、')
                    : '尚無商品明細'}
                </p>

                {order.notes && (
                  <div className="flex items-center gap-1.5 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
                    <StickyNote className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
                    <span className="line-clamp-1 break-all">{order.notes}</span>
                  </div>
                )}
              </div>

              {/* 第 4 列：44px 就地快切狀態／款項膠囊＋金額 */}
              <div
                className="mt-2 flex items-center justify-between gap-2 border-t border-border/60 pt-2"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!quickPolicy.canEditStatus || isRowUpdating}
                    onClick={() => setQuickEdit({ order, field: 'status' })}
                    aria-label={`快速變更 ${order.orderNumber} 訂單狀態`}
                    className="inline-flex min-h-11 items-center gap-1 rounded-full pr-1 transition-opacity hover:opacity-85 disabled:opacity-60"
                  >
                    <StatusBadge status={order.status} />
                    {quickPolicy.canEditStatus && !isRowUpdating && <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />}
                  </button>

                  <button
                    type="button"
                    disabled={!quickPolicy.canEditPayment || isRowUpdating}
                    onClick={() => setQuickEdit({ order, field: 'payment' })}
                    aria-label={`快速變更 ${order.orderNumber} 款項狀態`}
                    className="inline-flex min-h-11 items-center gap-1 rounded-full pr-1 transition-opacity hover:opacity-85 disabled:opacity-60"
                  >
                    <PaymentStatusBadge status={order.paymentStatus} />
                    {quickPolicy.canEditPayment && !isRowUpdating && <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />}
                  </button>

                  {unresolvedState.unresolved && (
                    <>
                      <Badge
                        variant="outline"
                        className="h-5 border-amber-500 bg-amber-50 px-1.5 text-[10px] text-amber-900 dark:border-amber-700 dark:bg-amber-950/80 dark:text-amber-200"
                      >
                        結果待確認
                      </Badge>
                      {unresolvedState.canRetry && onRetryUnresolved && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isRowUpdating}
                          aria-label={`重新確認訂單 ${order.orderNumber} 更新結果`}
                          className="min-h-11 border-amber-500 px-2.5 text-xs"
                          onClick={() => onRetryUnresolved(order)}
                        >
                          重新確認結果
                        </Button>
                      )}
                    </>
                  )}
                </div>

                <div className="shrink-0 text-right text-base font-bold text-foreground tabular-nums">
                  NT$ {order.total}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {/* 就地快速切換狀態／款項 Bottom Sheet */}
      <Sheet open={Boolean(quickEdit)} onOpenChange={(open) => { if (!open && !updatingQuick) setQuickEdit(null); }}>
        <SheetContent side="bottom" className="rounded-t-2xl pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <SheetHeader className="text-left">
            <SheetTitle>
              {quickEdit?.field === 'status' ? '快速切換訂單狀態' : '快速切換款項狀態'}
            </SheetTitle>
            <SheetDescription>
              #{quickEdit?.order.orderNumber} · {quickEdit?.order.customer.name}
            </SheetDescription>
          </SheetHeader>

          <div className="mt-4 grid grid-cols-1 gap-2">
            {quickEdit?.field === 'status'
              ? ORDER_STATUS_OPTIONS.map((option) => {
                  const isCurrent = quickEdit.order.status === option;
                  return (
                    <Button
                      key={option}
                      type="button"
                      variant={isCurrent ? 'default' : 'outline'}
                      className="h-12 justify-between text-base"
                      disabled={updatingQuick}
                      onClick={() => isCurrent ? setQuickEdit(null) : requestChange(option, () => handleQuickStatusPick(option))}
                    >
                      <span>{option}</span>
                      {isCurrent && <span className="text-xs opacity-80">目前狀態</span>}
                    </Button>
                  );
                })
              : PAYMENT_STATUS_OPTIONS.map((option) => {
                  const isCurrent = quickEdit?.order.paymentStatus === option;
                  return (
                    <Button
                      key={option}
                      type="button"
                      variant={isCurrent ? 'default' : 'outline'}
                      className="h-12 justify-between text-base"
                      disabled={updatingQuick}
                      onClick={() => void handleQuickPaymentPick(option)}
                    >
                      <span>{option}</span>
                      {isCurrent && <span className="text-xs opacity-80">目前狀態</span>}
                    </Button>
                  );
                })}
          </div>
        </SheetContent>
      </Sheet>
      {confirmation}
    </div>
  );
};

export default OrderListMobile;
