import { useOrderChangeConfirmation } from '@/hooks/useOrderChangeConfirmation';
import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Archive, MoreHorizontal, Printer, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/utils';

type OrderStatusOption = '訂單確認中' | '已抄單' | '已出貨' | '取消訂單';
const ORDER_STATUS_OPTIONS: OrderStatusOption[] = ['訂單確認中', '已抄單', '已出貨', '取消訂單'];
const PAYMENT_STATUS_OPTIONS = ['未收費', '已收費', '待轉帳', '未全款', '特殊'] as const;

interface OrderBatchToolbarProps {
  selectedCount: number;
  otherPageCount?: number;
  batchLoading: boolean;
  onUpdateStatus: (status: OrderStatusOption) => Promise<boolean>;
  onUpdatePayment: (status: string) => Promise<boolean>;
  onBatchDelete: () => void;
  onBatchArchive?: () => void;
  isD1Mode?: boolean;
  isArchivedView?: boolean;
  onPrintSelected?: () => void;
  onClearSelection?: () => void;
  /** 手機端呈現單列 68px 固定底欄（改狀態／改款項改由 Bottom Sheet 選擇，避免遮蓋卡片與分頁） */
  isMobile?: boolean;
}

const OrderBatchToolbar: React.FC<OrderBatchToolbarProps> = ({
  selectedCount,
  otherPageCount = 0,
  batchLoading,
  onUpdateStatus,
  onUpdatePayment,
  onBatchDelete,
  onBatchArchive,
  isD1Mode = false,
  isArchivedView = false,
  onPrintSelected,
  onClearSelection,
  isMobile = false,
}) => {
  const [batchOrderStatus, setBatchOrderStatus] = useState('');
  const [batchPaymentStatus, setBatchPaymentStatus] = useState('');
  const [mobileSheet, setMobileSheet] = useState<'status' | 'payment' | null>(null);

  const { requestChange, confirmation } = useOrderChangeConfirmation(`已選的 ${selectedCount} 筆訂單`, otherPageCount);
  const pageHint = otherPageCount > 0 ? `含其他頁 ${otherPageCount} 筆` : '';

  if (isMobile) {
    return (
      <>
        {confirmation}
        <div
          role="region"
          aria-label="批次操作工具列"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/98 px-2.5 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(0,0,0,0.12)] backdrop-blur-sm"
        >
          {pageHint && <p className="text-center text-xs text-muted-foreground">{pageHint}</p>}
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1">
              {onClearSelection && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-11 w-11 shrink-0 text-muted-foreground"
                  onClick={onClearSelection}
                  disabled={batchLoading}
                  aria-label="取消選取"
                >
                  <X className="h-5 w-5" />
                </Button>
              )}
              <span className="truncate rounded-full bg-primary/12 px-2.5 py-1 text-xs font-semibold text-primary tabular-nums">
                {batchLoading ? '處理中...' : `已選 ${selectedCount} 筆`}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                className="h-11 px-3 text-sm"
                disabled={batchLoading || isArchivedView}
                onClick={() => setMobileSheet('status')}
              >
                改狀態
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-11 border border-border px-3 text-sm"
                disabled={batchLoading || isArchivedView}
                onClick={() => setMobileSheet('payment')}
              >
                改款項
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-11 w-11 shrink-0"
                    disabled={batchLoading}
                    aria-label="更多批次操作"
                  >
                    <MoreHorizontal className="h-5 w-5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  {onPrintSelected && (
                    <>
                      <DropdownMenuItem
                        className="min-h-11 cursor-pointer gap-2"
                        onClick={onPrintSelected}
                      >
                        <Printer className="h-4 w-4" />
                        <span>列印已選（{selectedCount}）</span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  {isD1Mode ? (
                    !isArchivedView && onBatchArchive && (
                      <DropdownMenuItem
                        className="min-h-11 cursor-pointer gap-2"
                        onClick={onBatchArchive}
                      >
                        <Archive className="h-4 w-4" />
                        <span>批次封存（{selectedCount}）</span>
                      </DropdownMenuItem>
                    )
                  ) : (
                    <DropdownMenuItem
                      className="min-h-11 cursor-pointer gap-2 text-destructive focus:text-destructive"
                      onClick={onBatchDelete}
                    >
                      <Trash2 className="h-4 w-4" />
                      <span>批次刪除（{selectedCount}）</span>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>

        <Sheet
          open={Boolean(mobileSheet)}
          onOpenChange={(open) => {
            if (!open && !batchLoading) setMobileSheet(null);
          }}
        >
          <SheetContent side="bottom" className="rounded-t-2xl pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <SheetHeader className="text-left">
              <SheetTitle>
                {mobileSheet === 'status' ? '批次更新訂單狀態' : '批次更新款項狀態'}
              </SheetTitle>
              <SheetDescription>
                將同步套用至已選取的 {selectedCount} 筆訂單
              </SheetDescription>
            </SheetHeader>

            <div className="mt-4 grid grid-cols-1 gap-2">
              {mobileSheet === 'status'
                ? ORDER_STATUS_OPTIONS.map((option) => (
                    <Button
                      key={option}
                      type="button"
                      variant={option === '取消訂單' ? 'outline' : 'secondary'}
                      className={cn(
                        'h-12 justify-start text-base',
                        option === '取消訂單' && 'border-destructive/40 text-destructive hover:bg-destructive/10'
                      )}
                      disabled={batchLoading}
                      onClick={() => requestChange(option, async () => {
                        const ok = await onUpdateStatus(option);
                        if (ok) setMobileSheet(null);
                      })}
                    >
                      {option}
                    </Button>
                  ))
                : PAYMENT_STATUS_OPTIONS.map((option) => (
                    <Button
                      key={option}
                      type="button"
                      variant="secondary"
                      className="h-12 justify-start text-base"
                      disabled={batchLoading}
                      onClick={() => requestChange(option, async () => {
                        const ok = await onUpdatePayment(option);
                        if (ok) setMobileSheet(null);
                      })}
                    >
                      {option}
                    </Button>
                  ))}
            </div>
          </SheetContent>
        </Sheet>
      </>
    );
  }

  const selectClass =
    'h-9 rounded-md border border-input bg-background px-2.5 text-sm focus:outline-hidden focus:ring-2 focus:ring-ring';

  return (
    <div
      role="region"
      aria-label="批次操作工具列"
      className="border-b bg-muted/40 p-3"
    >
      {confirmation}
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <span className="rounded-full bg-primary/12 px-2.5 py-0.5 text-xs font-semibold text-primary tabular-nums">
            已選擇 {selectedCount} 筆 {pageHint}
          </span>
          <span className="font-normal text-muted-foreground">批次操作</span>
          {batchLoading && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
              處理中...
            </span>
          )}
          {onClearSelection && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 px-2 text-xs text-muted-foreground"
              onClick={onClearSelection}
              disabled={batchLoading}
            >
              <X className="mr-1 h-3.5 w-3.5" />
              取消選取
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isArchivedView && (
            <span className="text-xs text-muted-foreground">已封存訂單須先解除封存後才可修改狀態或款項</span>
          )}
          <div className="flex items-center gap-1.5">
            <select
              aria-label="批次訂單狀態"
              className={selectClass}
              value={batchOrderStatus}
              onChange={(e) => setBatchOrderStatus(e.target.value)}
              disabled={batchLoading || isArchivedView}
            >
              <option value="">選擇訂單狀態</option>
              {ORDER_STATUS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <Button
              type="button"
              onClick={() => requestChange(batchOrderStatus, async () => {
                const ok = await onUpdateStatus(batchOrderStatus as OrderStatusOption);
                if (ok) setBatchOrderStatus('');
              })}
              disabled={!batchOrderStatus || batchLoading || isArchivedView}
              className="h-9 shrink-0 px-3"
            >
              更新狀態
            </Button>
          </div>

          <div className="flex items-center gap-1.5">
            <select
              aria-label="批次款項狀態"
              className={selectClass}
              value={batchPaymentStatus}
              onChange={(e) => setBatchPaymentStatus(e.target.value)}
              disabled={batchLoading || isArchivedView}
            >
              <option value="">選擇款項狀態</option>
              {PAYMENT_STATUS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <Button
              type="button"
              variant="secondary"
              onClick={() => requestChange(batchPaymentStatus, async () => {
                const ok = await onUpdatePayment(batchPaymentStatus);
                if (ok) setBatchPaymentStatus('');
              })}
              disabled={!batchPaymentStatus || batchLoading || isArchivedView}
              className="h-9 shrink-0 border border-border px-3 font-medium"
            >
              更新款項
            </Button>
          </div>

          <div className="ml-1 flex items-center gap-2 border-l pl-3">
            {onPrintSelected && (
              <Button
                type="button"
                variant="outline"
                onClick={onPrintSelected}
                disabled={selectedCount === 0 || batchLoading}
                className="h-9 px-3"
              >
                <Printer className="mr-1.5 h-4 w-4" />
                列印 ({selectedCount})
              </Button>
            )}

            {isD1Mode ? (
              !isArchivedView && onBatchArchive && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={onBatchArchive}
                  disabled={selectedCount === 0 || batchLoading}
                  className="h-9 border border-border px-3 font-medium"
                >
                  <Archive className="mr-1.5 h-4 w-4" />
                  批次封存 ({selectedCount})
                </Button>
              )
            ) : (
              <Button
                type="button"
                variant="destructive"
                onClick={onBatchDelete}
                disabled={selectedCount === 0 || batchLoading}
                className="h-9 px-3 font-medium"
              >
                <Trash2 className="mr-1.5 h-4 w-4" />
                批次刪除 ({selectedCount})
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default OrderBatchToolbar;
