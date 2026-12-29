import React from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Columns3,
  LayoutList,
  RefreshCw,
  RotateCcw,
  Rows3,
  Table2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  WIDE_MAX_ALL_ROWS,
  WIDE_OPTIONAL_COLUMNS,
  type OrderViewMode,
  type WideDensity,
  type WideOptionalColumnKey,
  type WidePageSize,
} from '@/utils/orderWideTable';

interface OrderWideViewToolbarProps {
  viewMode: OrderViewMode;
  onViewModeChange: (mode: OrderViewMode) => void;
  hiddenColumns: readonly WideOptionalColumnKey[];
  onToggleColumn: (key: WideOptionalColumnKey) => void;
  onResetColumns: () => void;
  density: WideDensity;
  onDensityChange: (density: WideDensity) => void;
  pageSize: WidePageSize;
  onPageSizeChange: (size: WidePageSize) => void;
  isAllPageSizeDisabled: boolean;
  lifecycle: 'active' | 'archived' | 'all';
  totalLoadedCount: number;
  mismatchedCount: number;
  onRefresh: () => void;
}

const PAGE_SIZE_OPTIONS: ReadonlyArray<{ value: WidePageSize; label: string }> = [
  { value: 20, label: '20 筆' },
  { value: 50, label: '50 筆' },
  { value: 'all', label: '全部' },
];

const OrderWideViewToolbar: React.FC<OrderWideViewToolbarProps> = ({
  viewMode,
  onViewModeChange,
  hiddenColumns,
  onToggleColumn,
  onResetColumns,
  density,
  onDensityChange,
  pageSize,
  onPageSizeChange,
  isAllPageSizeDisabled,
  lifecycle,
  totalLoadedCount,
  mismatchedCount,
  onRefresh,
}) => {
  const hiddenSet = React.useMemo(() => new Set(hiddenColumns), [hiddenColumns]);
  const visibleOptionalCount = WIDE_OPTIONAL_COLUMNS.length - hiddenSet.size;
  const isWide = viewMode === 'wide';

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="訂單檢視模式"
          className="inline-flex rounded-md border border-border bg-background p-0.5"
        >
          <button
            type="button"
            aria-pressed={!isWide}
            onClick={() => onViewModeChange('standard')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
              !isWide
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <LayoutList className="h-3.5 w-3.5" />
            標準檢視
          </button>
          <button
            type="button"
            aria-pressed={isWide}
            onClick={() => onViewModeChange('wide')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
              isWide
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <Table2 className="h-3.5 w-3.5" />
            試算表寬表
          </button>
        </div>

        {isWide && lifecycle === 'archived' && (
          <span className="text-muted-foreground">
            封存歷史依到貨日由新到舊分頁（已載入 {totalLoadedCount} 筆）
          </span>
        )}
        {isWide && lifecycle === 'all' && (
          <span className="text-muted-foreground">
            全部訂單（含封存）依後端分頁順序顯示（已載入 {totalLoadedCount} 筆）
          </span>
        )}
        {isWide && lifecycle === 'active' && (
          <span className="text-muted-foreground">
            點編號開啟詳情；黑貓／7-11 匯出依預設順序
          </span>
        )}
      </div>

      {isWide && (
        <div className="flex flex-wrap items-center gap-2">
          {mismatchedCount > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 border-amber-400 bg-amber-50 px-2 text-xs text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
              onClick={onRefresh}
            >
              <RefreshCw className="h-3 w-3" />
              {mismatchedCount} 筆不符篩選・重新整理
            </Button>
          )}

          {/* 欄位顯示切換 Popover */}
          <Popover>
            <PopoverTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs">
                <Columns3 className="h-3.5 w-3.5" />
                欄位 ({visibleOptionalCount + 3}/16)
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-64 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-foreground">顯示欄位設定</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 gap-1 px-1.5 text-xs text-muted-foreground"
                  onClick={onResetColumns}
                >
                  <RotateCcw className="h-3 w-3" />
                  重設欄位顯示
                </Button>
              </div>
              <p className="mb-2 text-[11px] text-muted-foreground">
                固定欄位：勾選框、訂單編號、客戶姓名
              </p>
              <div className="grid grid-cols-1 gap-1.5">
                {WIDE_OPTIONAL_COLUMNS.map((col) => {
                  const checked = !hiddenSet.has(col.key);
                  return (
                    <label
                      key={col.key}
                      className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-xs hover:bg-accent"
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => onToggleColumn(col.key)}
                        aria-label={`顯示欄位：${col.label}`}
                      />
                      <span>{col.label}</span>
                    </label>
                  );
                })}
              </div>
            </PopoverContent>
          </Popover>

          {/* 列高密度切換 */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => onDensityChange(density === 'compact' ? 'comfortable' : 'compact')}
            aria-label={`切換列高密度，目前為${density === 'compact' ? '緊湊' : '舒適'}`}
          >
            <Rows3 className="h-3.5 w-3.5" />
            {density === 'compact' ? '緊湊' : '舒適'}
          </Button>

          {/* 每頁筆數切換 */}
          <div
            role="group"
            aria-label="每頁顯示筆數"
            className="inline-flex items-center rounded-md border border-border bg-background p-0.5"
          >
            {PAGE_SIZE_OPTIONS.map((opt) => {
              const disabled = opt.value === 'all' && isAllPageSizeDisabled;
              const active =
                opt.value === 'all'
                  ? pageSize === 'all' && !isAllPageSizeDisabled
                  : pageSize === opt.value || (pageSize === 'all' && isAllPageSizeDisabled && opt.value === 50);
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  title={
                    disabled
                      ? `已載入超過 ${WIDE_MAX_ALL_ROWS} 筆，自動改以每頁 50 筆顯示`
                      : undefined
                  }
                  onClick={() => onPageSizeChange(opt.value)}
                  className={cn(
                    'rounded px-2 py-0.5 text-xs font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                    active
                      ? 'bg-secondary text-secondary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                    disabled && 'cursor-not-allowed opacity-40 hover:text-muted-foreground'
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default OrderWideViewToolbar;
