import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Archive, ArchiveRestore, DollarSign, Edit, PackagePlus } from 'lucide-react';
import type { Order } from '@/types/order';
import {
  archiveD1Orders,
  fetchD1OrderDetail,
  isDefinitiveD1Rejection,
  unarchiveD1Order,
  type D1OrderDetailResponse,
} from '@/services/d1AdminService';
import { clearOrderCache } from '@/services/orderService';
import {
  D1OrderDetailsDialog,
  D1OrderPricingDialog,
  D1OrderReshipDialog,
} from './D1OrderEditDialogs';
import { useToast } from '@/hooks/use-toast';

interface D1OrderActionsSectionProps {
  order: Order;
  disabled: boolean;
  onOpenPriceSetup?: () => void;
  onReload: () => void;
}

const D1OrderActionsSection: React.FC<D1OrderActionsSectionProps> = ({
  order,
  disabled,
  onOpenPriceSetup,
  onReload,
}) => {
  const { toast } = useToast();
  const [detail, setDetail] = useState<D1OrderDetailResponse | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [pricingOpen, setPricingOpen] = useState(false);
  const [reshipOpen, setReshipOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const archiveOpRef = useRef<{ key: string; id: string } | null>(null);

  useEffect(() => {
    let active = true;
    setDetail(null);
    archiveOpRef.current = null;
    fetchD1OrderDetail(order.id)
      .then((data) => { if (active) setDetail(data); })
      .catch(() => { /* Non-fatal: basic order fields from list remain editable. */ });
    return () => { active = false; };
  }, [order.id, order.revision]);

  const isArchived = order.lifecycle_state === 'archived';
  const canReship = !disabled && order.order_type !== 'reship' && order.order_type !== 'legacy_import';
  const isTotalOnly = (detail?.amount_state ?? order.amount_state) === 'total_only';

  // P1-2 & P1-3: memoize enriched order with latest *_cents and store/note fields from detail
  const enrichedOrder = useMemo<Order>(() => ({
    ...order,
    amount_state: detail?.amount_state ?? order.amount_state,
    subtotal_cents: detail?.subtotal_cents !== undefined ? detail.subtotal_cents : order.subtotal_cents,
    shipping_cents: detail?.shipping_cents !== undefined ? detail.shipping_cents : order.shipping_cents,
    adjustment_cents: detail?.adjustment_cents !== undefined ? detail.adjustment_cents : order.adjustment_cents,
    total_cents: detail?.total_cents !== undefined ? detail.total_cents : order.total_cents,
    store_id: detail?.store_id ?? order.store_id,
    store_name: detail?.store_name ?? order.store_name,
    store_address: detail?.store_address ?? order.store_address,
    customer_note: detail?.customer_note ?? order.customer_note,
    admin_note: detail?.admin_note ?? order.admin_note,
  }), [order, detail]);

  const handleToggleArchive = async () => {
    if (archiving || typeof order.revision !== 'number') return;
    setArchiving(true);
    const key = `${order.id}:${order.revision}:${isArchived ? 'unarchive' : 'archive'}`;
    if (!archiveOpRef.current || archiveOpRef.current.key !== key) {
      archiveOpRef.current = { key, id: crypto.randomUUID() };
    }
    try {
      if (isArchived) {
        await unarchiveD1Order(order.id, order.revision, '管理員於訂單詳情解除封存', archiveOpRef.current.id);
        archiveOpRef.current = null;
        toast({ title: '已解除封存', description: `#${order.orderNumber} 已恢復為當期訂單` });
      } else {
        const res = await archiveD1Orders(
          [{ id: order.id, expected_revision: order.revision }],
          '管理員於訂單詳情封存',
          archiveOpRef.current.id,
        );
        archiveOpRef.current = null;
        if (res.skipped_unshipped_ids.includes(order.id)) {
          toast({
            title: '無法封存',
            description: '只有「已出貨」或「取消訂單」可封存，請先更新訂單狀態。',
            variant: 'destructive',
          });
          return;
        }
        toast({ title: '已封存訂單', description: `#${order.orderNumber} 已移至已封存分頁` });
      }
      clearOrderCache();
      onReload();
    } catch (err) {
      if (isDefinitiveD1Rejection(err)) archiveOpRef.current = null;
      toast({
        title: isArchived ? '解除封存失敗' : '封存失敗',
        description: err instanceof Error ? err.message : '請稍後再試',
        variant: 'destructive',
      });
    } finally { setArchiving(false); }
  };

  const handleSaved = () => {
    clearOrderCache();
    onReload();
  };

  const handlePricingClick = () => {
    if (isTotalOnly && onOpenPriceSetup) {
      onOpenPriceSetup();
      return;
    }
    setPricingOpen(true);
  };

  const adminNoteLabel = enrichedOrder.source === 'sheet_import' && !enrichedOrder.customer_note
    ? '匯入原備註／內部管理備註'
    : '內部管理備註（不對客顯示）';

  return (
    <div className="space-y-3">
      {enrichedOrder.admin_note && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-950 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-100">
          <div className="font-semibold">{adminNoteLabel}</div>
          <p className="mt-0.5 whitespace-pre-wrap break-words">{enrichedOrder.admin_note}</p>
        </div>
      )}

      {enrichedOrder.store_id && (
        <div className="text-xs text-muted-foreground">
          7-11 店號：<span className="font-mono font-semibold text-foreground">{enrichedOrder.store_id}</span>
          {enrichedOrder.store_name ? `（${enrichedOrder.store_name}）` : ''}
        </div>
      )}

      {/* D1 管理操作區（已停用物理刪單，改用封存／解封） */}
      <div className="rounded-lg border bg-muted/25 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-muted-foreground">D1 訂單管理操作</span>
          <Badge variant="outline" className="text-[10px]">
            {isArchived ? '已封存' : '當期'} · v{order.revision}
          </Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" className="h-10 sm:h-9" disabled={disabled || isArchived} onClick={() => setEditOpen(true)}>
            <Edit className="mr-1.5 h-3.5 w-3.5" /> 編輯詳情
          </Button>
          {order.order_type !== 'reship' && (
            <Button type="button" variant="outline" size="sm" className="h-10 sm:h-9" disabled={disabled || isArchived} onClick={handlePricingClick}>
              <DollarSign className="mr-1.5 h-3.5 w-3.5" /> {isTotalOnly ? '確認成交單價' : '核價／調價'}
            </Button>
          )}
          {canReship && (
            <Button type="button" variant="outline" size="sm" className="h-10 sm:h-9" onClick={() => setReshipOpen(true)}>
              <PackagePlus className="mr-1.5 h-3.5 w-3.5" /> 建立補寄單
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="h-10 border border-border sm:h-9"
            disabled={(disabled && !isArchived) || archiving || order.order_type === 'legacy_import'}
            onClick={() => void handleToggleArchive()}
          >
            {isArchived ? <ArchiveRestore className="mr-1.5 h-3.5 w-3.5" /> : <Archive className="mr-1.5 h-3.5 w-3.5" />}
            {archiving ? '處理中…' : isArchived ? '解除封存' : '封存訂單'}
          </Button>
        </div>
      </div>

      {detail?.reship_orders && detail.reship_orders.length > 0 && (
        <div className="rounded-lg border bg-card p-3 text-xs">
          <h4 className="mb-1.5 font-semibold text-muted-foreground">關聯補寄單（{detail.reship_orders.length}）</h4>
          <div className="space-y-1">
            {detail.reship_orders.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-medium">{r.order_number}</span>
                <span>{r.items_summary}</span>
                <span className="text-muted-foreground">{r.status}{r.due_date ? ` · ${r.due_date}` : ''}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {detail?.events && detail.events.length > 0 && (
        <details className="rounded-lg border bg-card px-3 py-2 text-xs">
          <summary className="cursor-pointer font-semibold text-muted-foreground">
            最近操作紀錄（{detail.events.length} 筆）
          </summary>
          <div className="mt-2 space-y-1.5 border-t pt-2">
            {detail.events.slice(0, 10).map((ev) => (
              <div key={ev.id} className="flex flex-wrap items-baseline justify-between gap-1 border-b border-border/40 pb-1 last:border-0">
                <span className="font-medium">{ev.event_type}</span>
                <span className="text-muted-foreground">{ev.actor}</span>
                {ev.reason && <span className="w-full text-muted-foreground">原因：{ev.reason}</span>}
              </div>
            ))}
          </div>
        </details>
      )}

      <D1OrderDetailsDialog order={enrichedOrder} open={editOpen} onClose={() => setEditOpen(false)} onSaved={handleSaved} />
      <D1OrderPricingDialog order={enrichedOrder} open={pricingOpen} onClose={() => setPricingOpen(false)} onSaved={handleSaved} />
      <D1OrderReshipDialog order={enrichedOrder} open={reshipOpen} onClose={() => setReshipOpen(false)} onCreated={() => handleSaved()} />
    </div>
  );
};

export default D1OrderActionsSection;
