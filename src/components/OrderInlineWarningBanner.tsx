import React from 'react';
import { Button } from '@/components/ui/button';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import type { InlineBannerNotice } from '@/hooks/useOrderInlineMutation';

interface OrderInlineWarningBannerProps {
  notices: InlineBannerNotice[];
  onDismiss: (id: string) => void;
  onDismissAll: () => void;
  onReload: () => void;
}

const OrderInlineWarningBanner: React.FC<OrderInlineWarningBannerProps> = ({
  notices,
  onDismiss,
  onDismissAll,
  onReload,
}) => {
  if (notices.length === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="border-b border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/70 dark:text-amber-100"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          {notices.map((notice) => (
            <div key={notice.id} className="flex flex-wrap items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" />
              <span className="font-mono font-semibold">#{notice.orderNumber}</span>
              <span className="break-words">{notice.message}</span>
              {notice.kind === 'stale' && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-6 gap-1 border-amber-500 bg-background px-2 text-[11px]"
                  onClick={() => {
                    onDismiss(notice.id);
                    onReload();
                  }}
                >
                  <RefreshCw className="h-3 w-3" />
                  重新載入
                </Button>
              )}
              <button
                type="button"
                aria-label={`關閉訂單 ${notice.orderNumber} 提示`}
                onClick={() => onDismiss(notice.id)}
                className="ml-auto inline-flex h-5 w-5 items-center justify-center rounded hover:bg-amber-200/70 dark:hover:bg-amber-900"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
        {notices.length > 1 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 shrink-0 px-2 text-[11px] text-amber-900 dark:text-amber-200"
            onClick={onDismissAll}
          >
            全部關閉
          </Button>
        )}
      </div>
    </div>
  );
};

export default OrderInlineWarningBanner;
