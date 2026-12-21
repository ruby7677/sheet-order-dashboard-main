import React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Order } from '@/types/order';
import { AlertTriangle } from 'lucide-react';

interface BatchDeleteConfirmDialogProps {
  /** 是否顯示對話框 */
  isOpen: boolean;
  /** 關閉對話框的回調函數 */
  onClose: () => void;
  /** 確認刪除的回調函數 */
  onConfirm: () => void;
  /** 要刪除的訂單列表 */
  orders: Order[];
  /** 是否正在處理刪除 */
  isDeleting: boolean;
  /** 刪除進度；遇到每分鐘次數上限時會暫停等待 */
  progress?: { done: number; total: number; waitingSeconds?: number } | null;
}

/**
 * 批次刪除訂單確認對話框元件（Radix Dialog：具備 Focus Trap、ESC 關閉與刪除中鎖定保護）
 */
const BatchDeleteConfirmDialog: React.FC<BatchDeleteConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  orders,
  isDeleting,
  progress,
}) => {
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !isDeleting) onClose();
      }}
    >
      <DialogContent
        className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
        onEscapeKeyDown={(e) => {
          if (isDeleting) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (isDeleting) e.preventDefault();
        }}
      >
        <DialogHeader className="shrink-0 border-b border-red-200 bg-red-50 px-4 py-4 pr-14 text-left dark:border-red-900 dark:bg-red-950/50 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-100 dark:bg-red-900/60">
              <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-base font-semibold text-red-900 dark:text-red-200 sm:text-lg">
                批次刪除訂單確認
              </DialogTitle>
              <DialogDescription className="mt-0.5 text-sm text-red-700 dark:text-red-300">
                此操作將永久刪除選中的訂單，無法復原
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-6">
          <p className="text-sm text-foreground">
            您即將刪除{' '}
            <span className="font-semibold text-red-600 dark:text-red-400 tabular-nums">
              {orders.length}
            </span>{' '}
            筆訂單：
          </p>

          {/* 訂單列表（支援橫向保護與長字串折行） */}
          <div className="max-h-60 overflow-auto rounded-lg border border-border">
            <table className="w-full min-w-[420px] text-sm">
              <thead className="sticky top-0 border-b border-border bg-muted">
                <tr>
                  <th className="p-2.5 text-left font-medium text-muted-foreground">訂單編號</th>
                  <th className="p-2.5 text-left font-medium text-muted-foreground">客戶姓名</th>
                  <th className="p-2.5 text-left font-medium text-muted-foreground">商品摘要</th>
                  <th className="p-2.5 text-right font-medium text-muted-foreground">總金額</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {orders.map((order, index) => (
                  <tr key={order.id} className={index % 2 === 0 ? 'bg-card' : 'bg-muted/30'}>
                    <td className="p-2.5 whitespace-nowrap">
                      <span className="rounded bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                        {order.orderNumber}
                      </span>
                    </td>
                    <td className="p-2.5 font-medium text-foreground">{order.customer.name}</td>
                    <td className="max-w-[200px] truncate p-2.5 text-muted-foreground">
                      {order.items.map((item) => `${item.product} x${item.quantity}`).join('、')}
                    </td>
                    <td className="p-2.5 text-right font-semibold text-foreground whitespace-nowrap tabular-nums">
                      NT$ {order.total}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-lg border border-red-200 bg-red-50 p-3.5 dark:border-red-900 dark:bg-red-950/50">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
              <div className="text-sm text-red-800 dark:text-red-200">
                <p className="mb-1 font-medium">重要提醒：</p>
                <ul className="list-inside list-disc space-y-1 text-red-700 dark:text-red-300">
                  <li>此操作將從 Google Sheets 中永久刪除這些訂單</li>
                  <li>刪除後無法復原，請確認您真的要執行此操作</li>
                  <li>刪除不會回補庫存，請管理員自行調整庫存數量</li>
                </ul>
              </div>
            </div>
          </div>
        </div>

        <div className="shrink-0 flex flex-col gap-2 border-t border-border bg-muted/40 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-end sm:px-6">
          {isDeleting && progress && (
            <p className="text-sm text-muted-foreground sm:mr-auto" aria-live="polite">
              已處理 {progress.done} / {progress.total} 筆
              {progress.waitingSeconds
                ? `，已達每分鐘次數上限，約 ${progress.waitingSeconds} 秒後自動繼續，請勿關閉頁面`
                : ''}
            </p>
          )}
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={isDeleting}
              className="h-11 flex-1 sm:h-10 sm:flex-none"
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={onConfirm}
              disabled={isDeleting}
              className="h-11 flex-1 font-medium sm:h-10 sm:flex-none"
            >
              {isDeleting ? (
                <span className="inline-flex items-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  刪除中...
                </span>
              ) : (
                `確認刪除 ${orders.length} 筆訂單`
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default BatchDeleteConfirmDialog;
