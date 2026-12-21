import { AlertTriangle, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface Props {
  groups: number;
  count: number;
  onView: () => void;
  onDismiss: () => void;
}

export function DuplicateOrderBanner({ groups, count, onView, onDismiss }: Props) {
  return (
    <div
      role="status"
      className="mx-auto mb-3 flex max-w-7xl flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-100"
    >
      <div className="flex min-w-0 items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
        <span>
          發現 <strong className="tabular-nums">{groups}</strong> 組重複電話（共{' '}
          <strong className="tabular-nums">{count}</strong> 筆訂單）
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-9 border-amber-400 bg-background/80 px-3 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-200 dark:hover:bg-amber-900/50"
          onClick={onView}
        >
          立即檢視
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-9 w-9 text-amber-800 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/50"
          aria-label="暫時關閉重複訂單提醒"
          onClick={onDismiss}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
