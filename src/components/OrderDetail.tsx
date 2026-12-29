import { useOrderChangeConfirmation } from '@/hooks/useOrderChangeConfirmation';
import React, { useState, useEffect } from 'react';
import HistoricalPriceSetup from './HistoricalPriceSetup';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import StatusBadge from './StatusBadge';
import PaymentStatusEditor, { type PaymentStatus } from './PaymentStatusEditor';
import OrderItemEditor from './OrderItemEditor';
import ConfirmActionDialog from './ConfirmActionDialog';
import { Order, OrderItem } from '@/types/order';
import { updateOrderStatus, deleteOrder, updateOrderItems, updateOrderPaymentStatus } from '@/services/orderService';
import { printOrders } from '@/utils/exportUtils';
import { Trash, Printer, Edit, Phone, Copy } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useIsMobile } from '@/hooks/use-mobile';
import { isD1Order } from '@/services/d1AdminService';
import { hasPendingOperation } from '@/services/orderMutations';
import { getQuickEditPolicy } from '@/utils/orderWideTable';
import D1OrderActionsSection from './D1OrderActionsSection';

export interface OrderCentsUpdate {
  subtotal_cents?: number;
  shipping_cents?: number;
  adjustment_cents?: number;
  total_cents?: number;
}

interface OrderDetailProps {
  order: Order | null;
  open: boolean;
  onClose: () => void;
  onOrderStatusUpdate: (
    orderId: string,
    newStatus?: '訂單確認中' | '已抄單' | '已出貨' | '取消訂單',
    newPaymentStatus?: PaymentStatus,
    newItems?: OrderItem[],
    newTotal?: number,
    newRevision?: string | number,
    cents?: OrderCentsUpdate
  ) => void;
}

const OrderDetail: React.FC<OrderDetailProps> = ({
  order,
  open,
  onClose,
  onOrderStatusUpdate,
}) => {
  const { requestChange, confirmation } = useOrderChangeConfirmation(`訂單 ${order?.orderNumber}`);
  const isMobile = useIsMobile();
  const [status, setStatus] = useState<'訂單確認中' | '已抄單' | '已出貨' | '取消訂單'>('訂單確認中');
  const [isUpdating, setIsUpdating] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [isEditingItems, setIsEditingItems] = useState(false);
  const [isPricing, setIsPricing] = useState(false);
  const [d1CatalogProducts, setD1CatalogProducts] = useState<Array<{ product_id: string; name: string; price: number }>>([]);
  const [currentOrder, setCurrentOrder] = useState<Order | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    if (order) {
      setStatus(order.status as '訂單確認中' | '已抄單' | '已出貨' | '取消訂單');
      setPaymentStatus(order.paymentStatus || '');
      setCurrentOrder(order);
    }
  }, [order]);

  useEffect(() => {
    if (!open) {
      setIsEditingItems(false);
      setIsPricing(false);
      setConfirmDeleteOpen(false);
    }
  }, [open]);

  const handleClose = () => {
    setIsEditingItems(false);
    onClose();
  };

  const handleOrderAction = async (
    label: string,
    run: () => Promise<void>,
  ) => {
    setIsUpdating(true);
    try { await run(); } catch (error) {
      toast({ title: '錯誤', description: error instanceof Error ? error.message : label, variant: 'destructive' });
    } finally { setIsUpdating(false); }
  };

  const handleStatusChange = (newStatus: '訂單確認中' | '已抄單' | '已出貨' | '取消訂單') =>
    order ? handleOrderAction('更新訂單狀態失敗', async () => {
      const receipt = await updateOrderStatus(order.id, newStatus, (currentOrder || order).revision);
      const locksItems = newStatus === '已出貨' || newStatus === '取消訂單';
      setStatus(newStatus);
      setCurrentOrder((o) => o ? { ...o, status: newStatus, revision: receipt.revision, can_edit_items: locksItems ? false : o.can_edit_items } : null);
      toast({ title: '成功', description: receipt.warning || '訂單狀態已更新' });
      onOrderStatusUpdate?.(order.id, newStatus, undefined, undefined, undefined, receipt.revision);
    }) : Promise.resolve();

  const handlePrint = () => {
    if (order && printOrders([currentOrder || order]) === false) {
      toast({ title: '請允許彈出視窗以列印訂單', variant: 'destructive' });
    }
  };

  const handleCopyOrderId = async () => {
    const targetId = (currentOrder || order)?.id;
    if (!targetId) return;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('clipboard unavailable');
      }
      await navigator.clipboard.writeText(targetId);
      toast({ title: '已複製訂單識別碼' });
    } catch {
      toast({ title: '複製失敗', description: '瀏覽器不支援或未授權剪貼簿，請手動選取複製', variant: 'destructive' });
    }
  };

  const handleDelete = () => { if (order && !isDeleting) setConfirmDeleteOpen(true); };

  const handleConfirmDelete = async () => {
    if (!order || isDeleting) return;
    setIsDeleting(true);
    try {
      const result = await deleteOrder(order.id, (currentOrder || order).revision);
      toast({ title: '成功', description: result.warning || '訂單已存檔並從清單移除' });
      setConfirmDeleteOpen(false);
      handleClose();
      window.dispatchEvent(new Event('orders:reload'));
      onOrderStatusUpdate?.(order.id);
    } catch (error) {
      toast({ title: '錯誤', description: `刪除訂單 ${order.orderNumber} 失敗：${error instanceof Error ? error.message : '未知錯誤'}`, variant: 'destructive' });
    } finally { setIsDeleting(false); }
  };

  const handlePaymentStatusChange = (newPaymentStatus: PaymentStatus) =>
    order ? handleOrderAction('更新款項狀態失敗', async () => {
      const receipt = await updateOrderPaymentStatus(order.id, newPaymentStatus, (currentOrder || order).revision);
      setCurrentOrder((o) => (o ? { ...o, paymentStatus: newPaymentStatus, revision: receipt.revision } : null));
      setPaymentStatus(newPaymentStatus);
      toast({ title: '成功', description: '款項狀態已更新' });
      onOrderStatusUpdate?.(order.id, undefined, newPaymentStatus, undefined, undefined, receipt.revision);
    }) : Promise.resolve();

  const handleEditItems = () => {
    const target = currentOrder || order;
    if (!target) return;
    if ((target.historical && target.unitPricesConfirmed === false) || target.amount_state === 'total_only') {
      setIsPricing(true);
      return;
    }
    if (!target.can_edit_items) return;
    if (isD1Order(target) && (!target.price_options || target.price_options.length === 0) && d1CatalogProducts.length === 0) {
      fetch('/api/settings/products', { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : null))
        .then((body) => {
          if (Array.isArray(body?.data)) {
            setD1CatalogProducts(
              (body.data as Array<{ id: string; name: string; price: number; is_active?: boolean }>)
                .filter((p) => p.is_active !== false)
                .map((p) => ({ product_id: p.id, name: p.name, price: p.price })),
            );
          }
        })
        .catch(() => { /* Keep existing items editable if product catalog fails temporarily */ });
    }
    setIsEditingItems(true);
  };

  const handleSaveItems = async (newItems: OrderItem[], newTotal: number) => {
    if (!currentOrder) return;
    setIsUpdating(true);
    try {
      const receipt = await updateOrderItems(currentOrder.id, newItems, newTotal, currentOrder.revision);
      const cents: OrderCentsUpdate = {
        ...(typeof receipt.subtotal_cents === 'number' ? { subtotal_cents: receipt.subtotal_cents } : {}),
        ...(typeof receipt.shipping_cents === 'number' ? { shipping_cents: receipt.shipping_cents } : {}),
        ...(typeof receipt.adjustment_cents === 'number' ? { adjustment_cents: receipt.adjustment_cents } : {}),
        ...(typeof receipt.total_cents === 'number' ? { total_cents: receipt.total_cents } : {}),
      };
      const updatedOrder: Order = {
        ...currentOrder,
        ...cents,
        items: receipt.items || newItems,
        total: receipt.total ?? newTotal,
        revision: receipt.revision,
      };
      setCurrentOrder(updatedOrder);
      toast({ title: '成功', description: '訂單商品已更新' });
      onOrderStatusUpdate?.(
        currentOrder.id,
        status,
        undefined,
        receipt.items || newItems,
        receipt.total ?? newTotal,
        receipt.revision,
        cents
      );
      setIsEditingItems(false);
    } catch (error) {
      toast({ title: '錯誤', description: error instanceof Error ? error.message : '更新訂單商品失敗', variant: 'destructive' });
    } finally {
      setIsUpdating(false);
    }
  };

  if (!order) return null;

  const activeOrder = currentOrder || order;
  const d1Mode = isD1Order(activeOrder);
  const isArchived = activeOrder.lifecycle_state === 'archived';
  const statusControlsDisabled = isUpdating || isArchived || Boolean(activeOrder.operation_pending) || activeOrder.can_manage === false;
  const quickPolicy = getQuickEditPolicy(activeOrder, hasPendingOperation(activeOrder.id));
  const needsPriceSetup = Boolean(
    ((activeOrder.historical && activeOrder.unitPricesConfirmed === false) || activeOrder.amount_state === 'total_only') &&
      !isArchived &&
      !activeOrder.operation_pending &&
      activeOrder.can_manage !== false
  );
  const canEditItems =
    Boolean(activeOrder.can_edit_items) &&
    activeOrder.status !== '已出貨' &&
    activeOrder.status !== '取消訂單';
  const canOpenItemAction = canEditItems || needsPriceSetup;
  const itemActionDisabled = statusControlsDisabled || !canOpenItemAction;
  const itemActionLabel = needsPriceSetup ? '確認成交單價' : '編輯商品';
  const itemLockReason = isUpdating
    ? null
    : activeOrder.operation_pending
      ? '此訂單有待核對操作，請先完成操作核對後再編輯商品。'
      : activeOrder.can_manage === false
        ? '此訂單目前為唯讀狀態，暫不支援直接修改商品。'
        : !needsPriceSetup && !canEditItems && activeOrder.unitPricesConfirmed === true
          ? '此訂單曾出貨或已取消，依庫存保護規則不可修改商品。'
          : null;
  const sanitizedTel = activeOrder.customer.phone.replace(/[^\d+]/g, '');
  const ModalHeader = isMobile ? SheetHeader : DialogHeader;
  const ModalTitle = isMobile ? SheetTitle : DialogTitle;
  const ModalDescription = isMobile ? SheetDescription : DialogDescription;

  const detailView = (
    <>
      {/* 標題區 */}
      <ModalHeader className={isMobile ? 'shrink-0 border-b px-4 py-3 pr-14 text-left' : 'shrink-0 border-b px-6 py-4 pr-14 text-left'}>
        <div className="flex flex-wrap items-center gap-2">
          <ModalTitle className={isMobile ? 'text-base font-semibold' : 'text-lg font-semibold'}>
            訂單詳情 #{activeOrder.orderNumber}
          </ModalTitle>
          <StatusBadge status={status} />
        </div>
        <ModalDescription className="text-xs">建立時間：{activeOrder.createdAt || '不明'}</ModalDescription>
        {activeOrder.id && !activeOrder.id.startsWith('generated_id_') && (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="shrink-0">訂單識別碼：</span>
            <span className="font-mono text-xs break-all text-muted-foreground">{activeOrder.id}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-6 w-6 shrink-0"
              aria-label="複製訂單識別碼"
              title="複製訂單識別碼"
              onClick={handleCopyOrderId}
            >
              <Copy className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
      </ModalHeader>

      {/* 置頂固定快捷狀態列：點開即改，不必捲到最底端 */}
      <div className="shrink-0 border-b bg-muted/35 px-4 py-3 sm:px-6">
        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <span className="text-xs font-medium text-muted-foreground">訂單狀態</span>
            <Select value={status} onValueChange={(value: '訂單確認中' | '已抄單' | '已出貨' | '取消訂單') => requestChange(value, () => handleStatusChange(value))} disabled={isUpdating || !quickPolicy.canEditStatus}>
              <SelectTrigger title={quickPolicy.statusReason} className="h-11 w-full bg-background text-sm" aria-label="變更訂單狀態">
                <SelectValue placeholder="選擇狀態" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="訂單確認中">訂單確認中</SelectItem>
                <SelectItem value="已抄單">已抄單</SelectItem>
                <SelectItem value="已出貨">已出貨</SelectItem>
                <SelectItem value="取消訂單">取消訂單</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <span className="text-xs font-medium text-muted-foreground">款項狀態</span>
            <PaymentStatusEditor
              value={paymentStatus}
              onChange={handlePaymentStatusChange}
              disabled={isUpdating || !quickPolicy.canEditPayment}
            />
          </div>
        </div>
      </div>

      {/* 主內容捲動區 */}
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
        {(d1Mode ? activeOrder.customer_note : activeOrder.notes) && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-100">
            <div className="text-xs font-semibold text-amber-900 dark:text-amber-300">客戶備註</div>
            <p className="mt-1 whitespace-pre-wrap break-words">{d1Mode ? activeOrder.customer_note : activeOrder.notes}</p>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 rounded-lg border bg-card p-3">
            <h3 className="text-xs font-semibold text-muted-foreground">客戶資訊</h3>
            <p className="font-medium text-foreground">{activeOrder.customer.name}</p>
            {sanitizedTel ? (
              <a
                href={`tel:${sanitizedTel}`}
                className="inline-flex min-h-9 items-center gap-1.5 font-mono text-sm text-primary underline-offset-4 hover:underline"
              >
                <Phone className="h-3.5 w-3.5" />
                {activeOrder.customer.phone}
              </a>
            ) : (
              <p className="font-mono text-sm text-muted-foreground">{activeOrder.customer.phone}</p>
            )}
          </div>

          <div className="space-y-1 rounded-lg border bg-card p-3 text-sm">
            <h3 className="text-xs font-semibold text-muted-foreground">配送資訊</h3>
            <p><span className="text-muted-foreground">方式：</span>{activeOrder.deliveryMethod}</p>
            <p className="break-words"><span className="text-muted-foreground">地址／門市：</span>{activeOrder.deliveryAddress || '—'}</p>
            <p><span className="text-muted-foreground">到貨日：</span>{activeOrder.dueDate || '—'}{activeOrder.deliveryTime ? `（${activeOrder.deliveryTime}）` : ''}</p>
          </div>
        </div>

        {/* 訂購商品明細 */}
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">訂購商品</h3>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-10 sm:h-9"
              onClick={handleEditItems}
              disabled={itemActionDisabled}
              title={itemLockReason || undefined}
            >
              <Edit className="mr-1.5 h-4 w-4" />
              {itemActionLabel}
            </Button>
          </div>
          {itemLockReason && (
            <p className="mb-2 text-xs text-muted-foreground">{itemLockReason}</p>
          )}

          <div className="overflow-x-auto rounded-md border">
            <table className="w-full min-w-[300px] text-sm">
              <thead className="bg-muted/70 text-xs text-muted-foreground">
                <tr>
                  <th className="p-2 text-left font-medium">商品</th>
                  <th className="p-2 text-right font-medium whitespace-nowrap">單價</th>
                  <th className="p-2 text-right font-medium whitespace-nowrap">數量</th>
                  <th className="p-2 text-right font-medium whitespace-nowrap">小計</th>
                </tr>
              </thead>
              <tbody>
                {activeOrder.items.map((item, index) => (
                  <tr key={index} className="border-t">
                    <td className="p-2 break-words">{item.product}</td>
                    <td className="p-2 text-right whitespace-nowrap tabular-nums">
                      {activeOrder.unitPricesConfirmed === false ? '未確認' : `NT$ ${item.price}`}
                    </td>
                    <td className="p-2 text-right whitespace-nowrap tabular-nums">{item.quantity}</td>
                    <td className="p-2 text-right whitespace-nowrap tabular-nums">
                      {activeOrder.unitPricesConfirmed === false ? '未確認' : `NT$ ${item.subtotal}`}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t bg-muted/20">
                  <td colSpan={3} className="p-2 text-right font-medium">總計</td>
                  <td className="p-2 text-right font-bold whitespace-nowrap tabular-nums">NT$ {activeOrder.total}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <div className="rounded-lg border bg-card p-3 text-sm">
          <h3 className="mb-1 text-xs font-semibold text-muted-foreground">付款資訊</h3>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>付款方式：{activeOrder.paymentMethod || '—'}</span>
            <span className="font-semibold tabular-nums">應付金額：NT$ {activeOrder.total}</span>
          </div>
        </div>

        {d1Mode ? (
          <D1OrderActionsSection
            order={activeOrder}
            disabled={isUpdating || Boolean(activeOrder.operation_pending) || activeOrder.can_manage === false}
            onOpenPriceSetup={() => setIsPricing(true)}
            onReload={() => {
              window.dispatchEvent(new Event('orders:reload'));
              onOrderStatusUpdate(order.id);
              handleClose();
            }}
          />
        ) : (
          /* 破壞性操作移至內容底端危險區，避免手機 Footer 誤觸 */
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-destructive">刪除訂單</p>
                <p className="text-xs text-muted-foreground">同步刪除 Google Sheets 資料且不自動回補庫存。</p>
              </div>
              <Button
                type="button"
                variant="destructive"
                className="h-11 sm:h-9"
                onClick={handleDelete}
                disabled={isDeleting || Boolean(activeOrder.operation_pending) || activeOrder.can_manage === false}
              >
                <Trash className="mr-1.5 h-4 w-4" />
                刪除訂單
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* 精簡底部操作列（手機雙鈕並排不擠壓） */}
      <div className="shrink-0 flex gap-2 border-t bg-background px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:justify-end sm:px-6">
        <Button type="button" variant="outline" className="h-11 flex-1 sm:h-10 sm:flex-none" onClick={handlePrint}>
          <Printer className="mr-1.5 h-4 w-4" />
          列印訂單
        </Button>
        <Button type="button" className="h-11 flex-1 sm:h-10 sm:flex-none" onClick={handleClose}>
          關閉
        </Button>
      </div>
    </>
  );

  const innerContent = isEditingItems ? (
    <>
      <ModalTitle className="sr-only">編輯訂單商品</ModalTitle>
      <ModalDescription className="sr-only">調整訂單商品數量與項目</ModalDescription>
      <OrderItemEditor
        inline
        availableProducts={activeOrder.price_options?.length ? activeOrder.price_options : d1CatalogProducts}
        deliveryMethod={activeOrder.deliveryMethod}
        orderType={activeOrder.order_type}
        adjustmentCents={activeOrder.adjustment_cents}
        items={activeOrder.items}
        open={isEditingItems}
        onClose={() => setIsEditingItems(false)}
        onSave={handleSaveItems}
        isLoading={isUpdating}
      />
    </>
  ) : (
    detailView
  );

  return (
    <>
      {isMobile ? (
        <Sheet open={open} onOpenChange={(next) => { if (!next) handleClose(); }}>
          <SheetContent
            showCloseButton={!isEditingItems}
            side="bottom"
            className="flex h-[92dvh] flex-col gap-0 rounded-t-2xl p-0"
          >
            {innerContent}
          </SheetContent>
        </Sheet>
      ) : (
        <Dialog open={open} onOpenChange={(next) => { if (!next) handleClose(); }}>
          <DialogContent showCloseButton={!isEditingItems} className="flex max-h-[90dvh] flex-col gap-0 p-0 sm:max-w-[640px]">
            {innerContent}
          </DialogContent>
        </Dialog>
      )}

      {confirmation}
      <ConfirmActionDialog
        open={confirmDeleteOpen}
        title={`確定要刪除訂單 ${activeOrder.orderNumber} 嗎？`}
        description="此操作會同步刪除 Google Sheets 的訂單資料，無法從後台復原；刪除不會自動回補庫存，請管理員自行調整。"
        details={
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs text-muted-foreground">{activeOrder.orderNumber}</span>
              <span className="font-semibold tabular-nums">NT$ {activeOrder.total}</span>
            </div>
            <div className="font-medium">{activeOrder.customer.name}（{activeOrder.customer.phone}）</div>
          </div>
        }
        confirmLabel="確認刪除"
        busy={isDeleting}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => void handleConfirmDelete()}
      />

      <HistoricalPriceSetup
        order={activeOrder}
        open={isPricing}
        onClose={() => setIsPricing(false)}
        onSaved={() => {
          window.dispatchEvent(new Event('orders:reload'));
          handleClose();
          onOrderStatusUpdate(order.id);
        }}
      />
    </>
  );
};

export default OrderDetail;
