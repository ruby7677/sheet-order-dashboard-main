import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Printer, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface OrderBatchToolbarProps {
  selectedCount: number;
  batchLoading: boolean;
  onUpdateStatus: (status: '訂單確認中' | '已抄單' | '已出貨' | '取消訂單') => Promise<boolean>;
  onUpdatePayment: (status: string) => Promise<boolean>;
  onBatchDelete: () => void;
  onPrintSelected?: () => void;
  onClearSelection?: () => void;
  /** 手機端以固定底部浮動條呈現（拇指好操作，暫時取代底部導覽列） */
  isMobile?: boolean;
}

const OrderBatchToolbar: React.FC<OrderBatchToolbarProps> = ({
  selectedCount,
  batchLoading,
  onUpdateStatus,
  onUpdatePayment,
  onBatchDelete,
  onPrintSelected,
  onClearSelection,
  isMobile = false,
}) => {
  const [batchOrderStatus, setBatchOrderStatus] = useState('');
  const [batchPaymentStatus, setBatchPaymentStatus] = useState('');

  const selectClass =
    'h-11 rounded-md border border-input bg-background px-2.5 text-base focus:outline-hidden focus:ring-2 focus:ring-ring sm:h-9 sm:text-sm';

  return (
    <div
      role="region"
      aria-label="批次操作工具列"
      className={cn(
        isMobile
          ? 'fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/98 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(0,0,0,0.12)] backdrop-blur-sm'
          : 'border-b bg-muted/40 p-3'
      )}
    >
      <div className="mx-auto flex max-w-7xl flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        {/* 已選筆數＋取消選取 */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <span className="rounded-full bg-primary/12 px-2.5 py-0.5 text-xs font-semibold text-primary tabular-nums">
              已選擇 {selectedCount} 筆
            </span>
            <span className="hidden sm:inline text-muted-foreground font-normal">批次操作</span>
            {batchLoading && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                處理中...
              </span>
            )}
          </div>

          {onClearSelection && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-9 px-2 text-xs text-muted-foreground"
              onClick={onClearSelection}
              disabled={batchLoading}
            >
              <X className="mr-1 h-3.5 w-3.5" />
              取消選取
            </Button>
          )}
        </div>

        {/* 操作控制組：分離狀態／款項（主色與中性色）與批次刪除（破壞性紅鈕） */}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          {/* 訂單狀態批次更新 */}
          <div className="flex items-center gap-1.5">
            <select
              aria-label="批次訂單狀態"
              className={cn(selectClass, 'flex-1 sm:flex-none')}
              value={batchOrderStatus}
              onChange={(e) => setBatchOrderStatus(e.target.value)}
              disabled={batchLoading}
            >
              <option value="">選擇訂單狀態</option>
              <option value="訂單確認中">訂單確認中</option>
              <option value="已抄單">已抄單</option>
              <option value="已出貨">已出貨</option>
              <option value="取消訂單">取消訂單</option>
            </select>
            <Button
              type="button"
              onClick={async () => {
                if (!batchOrderStatus || selectedCount === 0) return;
                const ok = await onUpdateStatus(
                  batchOrderStatus as '訂單確認中' | '已抄單' | '已出貨' | '取消訂單'
                );
                if (ok) setBatchOrderStatus('');
              }}
              disabled={!batchOrderStatus || batchLoading}
              className="h-11 shrink-0 px-3 sm:h-9"
            >
              更新狀態
            </Button>
          </div>

          {/* 款項狀態批次更新（改用中性深色／次要主色，不再與刪除鈕撞紅） */}
          <div className="flex items-center gap-1.5">
            <select
              aria-label="批次款項狀態"
              className={cn(selectClass, 'flex-1 sm:flex-none')}
              value={batchPaymentStatus}
              onChange={(e) => setBatchPaymentStatus(e.target.value)}
              disabled={batchLoading}
            >
              <option value="">選擇款項狀態</option>
              <option value="未收費">未收費</option>
              <option value="已收費">已收費</option>
              <option value="待轉帳">待轉帳</option>
              <option value="未全款">未全款</option>
              <option value="特殊">特殊</option>
            </select>
            <Button
              type="button"
              variant="secondary"
              onClick={async () => {
                if (!batchPaymentStatus || selectedCount === 0) return;
                const ok = await onUpdatePayment(batchPaymentStatus);
                if (ok) setBatchPaymentStatus('');
              }}
              disabled={!batchPaymentStatus || batchLoading}
              className="h-11 shrink-0 border border-border px-3 font-medium sm:h-9"
            >
              更新款項
            </Button>
          </div>

          {/* 列印與批次刪除分開擺放 */}
          <div className="flex items-center gap-2 sm:ml-2 sm:border-l sm:pl-3">
            {onPrintSelected && (
              <Button
                type="button"
                variant="outline"
                onClick={onPrintSelected}
                disabled={selectedCount === 0 || batchLoading}
                className="h-11 flex-1 px-3 sm:h-9 sm:flex-none"
              >
                <Printer className="mr-1.5 h-4 w-4" />
                列印 ({selectedCount})
              </Button>
            )}

            <Button
              type="button"
              variant="destructive"
              onClick={onBatchDelete}
              disabled={selectedCount === 0 || batchLoading}
              className="h-11 flex-1 px-3 font-medium sm:h-9 sm:flex-none"
            >
              <Trash2 className="mr-1.5 h-4 w-4" />
              批次刪除 ({selectedCount})
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default OrderBatchToolbar;
