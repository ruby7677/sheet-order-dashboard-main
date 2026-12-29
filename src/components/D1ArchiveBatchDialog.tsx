import React, { useEffect, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Archive, AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { Order } from '@/types/order';
import {
  archiveD1Orders,
  isDefinitiveD1Rejection,
  type D1ArchiveBatchResult,
} from '@/services/d1AdminService';

const MAX_ARCHIVE_BATCH_SIZE = 100;

interface ArchiveBatch {
  operationId: string;
  orders: Order[];
}

/** 已送出過的封存計畫：只保留未完成批次，並累計已完成批次的結果。 */
interface ArchivePlan {
  reason: string;
  remaining: ArchiveBatch[];
  completedBatches: number;
  archivedIds: string[];
  skippedIds: string[];
  missingDueOrders: D1ArchiveBatchResult['missing_due_date_orders'];
  /** 上次為明確拒絕（確定未寫入）時，重試可改用重新載入後的版本。 */
  refreshRevisions: boolean;
}

interface D1ArchiveBatchDialogProps {
  open: boolean;
  orders: Order[];
  onClose: () => void;
  onArchived: (result: D1ArchiveBatchResult) => void;
}

const D1ArchiveBatchDialog: React.FC<D1ArchiveBatchDialogProps> = ({
  open,
  orders,
  onClose,
  onArchived,
}) => {
  const [reason, setReason] = useState('週期結案封存');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<D1ArchiveBatchResult | null>(null);
  const [plan, setPlan] = useState<ArchivePlan | null>(null);
  const orderNumbersRef = useRef(new Map<string, string>());
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setReason('週期結案封存');
      setError('');
      setResult(null);
      setPlan(null);
      orderNumbersRef.current = new Map();
    }
    wasOpenRef.current = open;
  }, [open]);

  // 部分完成後父層會重新載入並改變 orders，因此剩餘批次以 plan 內的快照為準。
  const pendingOrders = plan ? plan.remaining.flatMap((batch) => batch.orders) : orders;
  const validTargets = pendingOrders.filter((o) => typeof o.revision === 'number' && o.revision >= 1);
  const unshippedPreview = validTargets.filter((o) => o.status !== '已出貨' && o.status !== '取消訂單');
  const chunkCount = plan ? plan.remaining.length : Math.ceil(validTargets.length / MAX_ARCHIVE_BATCH_SIZE);
  const hasPartial = Boolean(plan && plan.completedBatches > 0);

  const createPlan = (): ArchivePlan => {
    const remaining: ArchiveBatch[] = [];
    for (let i = 0; i < validTargets.length; i += MAX_ARCHIVE_BATCH_SIZE) {
      remaining.push({ operationId: crypto.randomUUID(), orders: validTargets.slice(i, i + MAX_ARCHIVE_BATCH_SIZE) });
    }
    for (const order of validTargets) orderNumbersRef.current.set(order.id, order.orderNumber);
    return {
      reason: reason.trim() || '週期結案封存',
      remaining,
      completedBatches: 0,
      archivedIds: [],
      skippedIds: [],
      missingDueOrders: [],
      refreshRevisions: false,
    };
  };

  const toResult = (current: ArchivePlan): D1ArchiveBatchResult => ({
    success: true,
    archived_ids: current.archivedIds,
    archived_count: current.archivedIds.length,
    skipped_unshipped_ids: current.skippedIds,
    missing_due_date_orders: current.missingDueOrders,
    message: `已封存 ${current.archivedIds.length} 筆訂單`,
  });

  const handleConfirm = async () => {
    if (submitting || validTargets.length === 0) return;
    setSubmitting(true);
    setError('');
    let current = plan ?? createPlan();
    if (current.refreshRevisions) {
      const latest = new Map(orders.map((o) => [o.id, o]));
      current = {
        ...current,
        refreshRevisions: false,
        remaining: current.remaining.map((batch) => ({
          ...batch,
          orders: batch.orders.map((o) => {
            const fresh = latest.get(o.id);
            return typeof fresh?.revision === 'number' ? fresh : o;
          }),
        })),
      };
    }
    const archivedBefore = current.archivedIds.length;

    try {
      while (current.remaining.length > 0) {
        const [batch, ...rest] = current.remaining;
        const outcome = await archiveD1Orders(
          batch.orders.map((o) => ({ id: o.id, expected_revision: o.revision as number })),
          current.reason,
          batch.operationId,
        );
        current = {
          ...current,
          remaining: rest,
          completedBatches: current.completedBatches + 1,
          archivedIds: [...current.archivedIds, ...(outcome.archived_ids ?? [])],
          skippedIds: [...current.skippedIds, ...(outcome.skipped_unshipped_ids ?? [])],
          missingDueOrders: outcome.missing_due_date_orders ?? [],
        };
      }
      const merged = toResult(current);
      setPlan(null);
      setResult(merged);
      onArchived(merged);
    } catch (err) {
      const message = err instanceof Error ? err.message : '批次封存失敗，請稍後以相同內容重試';
      const definitive = isDefinitiveD1Rejection(err);
      if (current.completedBatches > 0) {
        setPlan({ ...current, refreshRevisions: definitive });
        setError(`已封存 ${current.archivedIds.length} 筆，其餘失敗：${message}`);
        if (current.archivedIds.length > archivedBefore) onArchived(toResult(current));
      } else {
        // 明確拒絕代表未寫入，可重新調整；結果不明則保留原批次與識別碼。
        setPlan(definitive ? null : current);
        setError(message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !submitting) onClose(); }}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 p-0 sm:max-w-lg">
        <DialogHeader className="shrink-0 border-b px-5 py-4 text-left">
          <DialogTitle className="flex items-center gap-2">
            <Archive className="h-5 w-5 text-primary" />
            {result ? '批次封存結果' : `批次封存 ${pendingOrders.length} 筆訂單`}
          </DialogTitle>
          <DialogDescription>
            D1 主庫採軟封存結案，不物理刪除歷史資料；封存後可於「已封存」分頁查閱或解除封存。
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm">
          {!result ? (
            <>
              {chunkCount > 1 && (
                <div className="flex items-start gap-2 rounded-md border border-blue-300 bg-blue-50 p-3 text-blue-950 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    已選取超過單批上限（{MAX_ARCHIVE_BATCH_SIZE} 筆），將自動分為 <strong>{chunkCount}</strong> 批依序封存。
                  </div>
                </div>
              )}

              {unshippedPreview.length > 0 && (
                <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    其中 <strong>{unshippedPreview.length}</strong> 筆尚未標記為「已出貨」或「取消訂單」，送出時伺服器會自動略過並列出未封存清單。
                  </div>
                </div>
              )}

              <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border bg-muted/30 p-2.5 text-xs">
                {pendingOrders.map((order) => (
                  <div key={order.id} className="flex items-center justify-between gap-2">
                    <span className="font-mono">{order.orderNumber}</span>
                    <span className="truncate">{order.customer.name}</span>
                    <span className="shrink-0 text-muted-foreground">{order.status}</span>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="archive-reason">封存原因</Label>
                <Input
                  id="archive-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={300}
                  disabled={submitting || plan !== null}
                  placeholder="例如：本週出貨結案封存"
                />
              </div>

              {error && <p role="alert" className="text-destructive">{error}</p>}
            </>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 p-3 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  已封存 <strong>{result.archived_ids.length}</strong> 筆訂單
                </span>
              </div>

              {result.skipped_unshipped_ids.length > 0 && (
                <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                  <div className="font-semibold">
                    已略過未出貨／未取消訂單（{result.skipped_unshipped_ids.length} 筆）：
                  </div>
                  <p className="font-mono text-xs break-all">
                    {result.skipped_unshipped_ids.map((id) => orderNumbersRef.current.get(id) || id).join('、')}
                  </p>
                </div>
              )}

              {result.missing_due_date_orders.length > 0 && (
                <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                  <div className="font-semibold">
                    當期仍有無到貨日訂單提醒（{result.missing_due_date_orders.length} 筆）：
                  </div>
                  <p className="font-mono text-xs break-all">
                    {result.missing_due_date_orders.map((o) => o.order_number).join('、')}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="shrink-0 gap-2 border-t px-5 py-3">
          {!result ? (
            <>
              <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>
                {hasPartial ? '關閉' : '取消'}
              </Button>
              <Button
                type="button"
                disabled={submitting || validTargets.length === 0}
                onClick={() => void handleConfirm()}
              >
                {submitting ? '封存中…' : `${hasPartial ? '重試剩餘封存' : '確認封存'}（${validTargets.length} 筆）`}
              </Button>
            </>
          ) : (
            <Button type="button" onClick={onClose}>
              完成
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default D1ArchiveBatchDialog;
