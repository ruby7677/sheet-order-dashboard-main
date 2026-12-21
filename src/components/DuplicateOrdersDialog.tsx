import React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { DuplicateGroup } from '@/services/orderService';
import { AlertTriangle, CheckCircle2, Phone, User, Hash } from 'lucide-react';

interface DuplicateOrdersDialogProps {
  /** 是否顯示對話框 */
  isOpen: boolean;
  /** 關閉對話框的回調函數 */
  onClose: () => void;
  /** 重複訂單群組列表 */
  duplicateGroups: DuplicateGroup[];
  /** 點擊訂單的回調函數 */
  onOrderClick?: (orderId: string) => void;
  /** 是否為警示強調模式 */
  isAutoAlert?: boolean;
}

/**
 * 重複訂單顯示對話框元件（Radix Dialog：Focus Trap、ESC、手機堆疊卡片、避免雙重觸發）
 */
const DuplicateOrdersDialog: React.FC<DuplicateOrdersDialogProps> = ({
  isOpen,
  onClose,
  duplicateGroups,
  onOrderClick,
  isAutoAlert = false,
}) => {
  const totalDuplicateOrders = duplicateGroups.reduce((sum, group) => sum + group.count, 0);

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader
          className={`shrink-0 border-b border-border px-4 py-4 pr-14 text-left sm:px-6 ${
            isAutoAlert
              ? 'bg-red-50 dark:bg-red-950/50'
              : 'bg-amber-50 dark:bg-amber-950/50'
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                isAutoAlert
                  ? 'bg-red-100 dark:bg-red-900/60'
                  : 'bg-amber-100 dark:bg-amber-900/60'
              }`}
            >
              <AlertTriangle
                className={`h-5 w-5 ${
                  isAutoAlert
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              />
            </div>
            <div className="min-w-0">
              <DialogTitle
                className={`text-base font-semibold sm:text-lg ${
                  isAutoAlert
                    ? 'text-red-900 dark:text-red-200'
                    : 'text-amber-900 dark:text-amber-200'
                }`}
              >
                {isAutoAlert ? '重複訂單警示' : '重複訂單檢測結果'}
              </DialogTitle>
              <DialogDescription
                className={`mt-0.5 text-sm ${
                  isAutoAlert
                    ? 'text-red-700 dark:text-red-300'
                    : 'text-amber-800 dark:text-amber-300'
                }`}
              >
                {duplicateGroups.length === 0
                  ? '目前所有訂單的電話號碼皆未重複'
                  : `發現 ${duplicateGroups.length} 組重複電話，共 ${totalDuplicateOrders} 筆訂單`}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {duplicateGroups.length === 0 ? (
            <div className="py-8 text-center">
              <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-950/70">
                <CheckCircle2 className="h-7 w-7 text-emerald-600 dark:text-emerald-400" />
              </div>
              <h3 className="text-base font-medium text-foreground">沒有發現重複訂單</h3>
              <p className="mt-1 text-sm text-muted-foreground">所有訂單的電話號碼都是唯一的</p>
            </div>
          ) : (
            <div className="space-y-4">
              {duplicateGroups.map((group, groupIndex) => (
                <div
                  key={group.normalizedPhone}
                  className="overflow-hidden rounded-lg border border-border"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/60 px-3.5 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Phone className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="font-mono text-sm font-semibold text-foreground break-all">
                        {group.phone}
                      </span>
                      <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:bg-red-950/70 dark:text-red-200 tabular-nums">
                        {group.count} 筆重複
                      </span>
                    </div>
                    <span className="text-xs text-muted-foreground">群組 #{groupIndex + 1}</span>
                  </div>

                  <div className="divide-y divide-border">
                    {group.orders.map((order, orderIndex) => (
                      <div
                        key={order.id}
                        role={onOrderClick ? 'button' : undefined}
                        tabIndex={onOrderClick ? 0 : undefined}
                        className={`flex flex-col gap-2.5 p-3.5 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                          onOrderClick
                            ? 'cursor-pointer hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
                            : ''
                        }`}
                        onClick={() => onOrderClick?.(order.id)}
                        onKeyDown={(e) => {
                          if (
                            onOrderClick &&
                            e.target === e.currentTarget &&
                            (e.key === 'Enter' || e.key === ' ')
                          ) {
                            e.preventDefault();
                            onOrderClick(order.id);
                          }
                        }}
                      >
                        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5">
                          <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                            <Hash className="h-3.5 w-3.5 text-muted-foreground" />
                            {order.orderNumber}
                          </span>
                          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground break-words">
                            <User className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            {order.customerName}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground break-all">
                            <Phone className="h-3.5 w-3.5 shrink-0" />
                            {order.customerPhone}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 sm:justify-end">
                          <span className="text-xs text-muted-foreground">
                            訂單 #{orderIndex + 1}
                          </span>
                          {onOrderClick && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-10 px-3 text-xs sm:h-8"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOrderClick(order.id);
                              }}
                            >
                              查看詳情
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="shrink-0 flex flex-col gap-2 border-t border-border bg-muted/40 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p className="text-xs text-muted-foreground sm:text-sm">
            {duplicateGroups.length > 0
              ? '點擊任一訂單可立即開啟詳情核對是否為重複下單。'
              : ''}
          </p>
          <Button
            type="button"
            variant={isAutoAlert ? 'destructive' : 'default'}
            onClick={onClose}
            className="h-11 w-full sm:h-10 sm:w-auto"
          >
            {isAutoAlert ? '我知道了' : '關閉'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default DuplicateOrdersDialog;
