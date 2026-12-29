import React from 'react';
import { Button } from '@/components/ui/button';
import QuickSearch from './QuickSearch';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  AlertTriangle,
  Calendar,
  Download,
  MoreHorizontal,
  Printer,
  X,
} from 'lucide-react';
import { FilterCriteria } from '@/types/filters';
import { getDeliveryPeriodRange } from '@/utils/deliveryPeriod';
import { countActiveOrderFilters, isMeaningfulFilterValue } from '@/utils/orderFilterUtils';
import { cn } from '@/lib/utils';
import SheetsMirrorBadge from './SheetsMirrorBadge';

interface OrderCopilotQuickBarProps {
  filters: FilterCriteria;
  onUpdateFilters: (patch: Partial<FilterCriteria>) => void;
  onResetAll: () => void;
  isD1Mode?: boolean;
  missingDueDateCount?: number;
}

/**
 * 現場副駕駛頂部快速列：常駐 16px 搜尋框 + 單行橫滑快篩膠囊
 */
export const OrderCopilotQuickBar: React.FC<OrderCopilotQuickBarProps> = ({
  filters,
  onUpdateFilters,
  onResetAll,
  isD1Mode = false,
  missingDueDateCount = 0,
}) => {
  const currentPeriod = getDeliveryPeriodRange(new Date(), 'current');
  const isCurrentPeriod =
    !filters.dueMissing &&
    filters.dateRange?.startDate === currentPeriod.startDate &&
    filters.dateRange?.endDate === currentPeriod.endDate;
  const activeCount = countActiveOrderFilters(filters);
  const currentLifecycle = filters.lifecycle ?? 'active';

  const chipClass = (active: boolean) =>
    cn(
      'h-10 shrink-0 rounded-full border px-3.5 text-sm font-medium transition-colors sm:h-8 sm:px-3 sm:text-xs',
      active
        ? 'border-primary bg-primary text-primary-foreground shadow-xs'
        : 'border-border bg-background text-foreground hover:bg-accent'
    );

  return (
    <div className="space-y-2">
      {/* 常駐搜尋框（16px 防 iOS 放大） */}
      <QuickSearch
        value={filters.search ?? ''}
        onSearch={(search) => onUpdateFilters({ search })}
        label="快速搜尋訂單"
        placeholder="快搜訂單編號、識別碼、姓名或電話（按 / 聚焦）"
      />

      {/* 單行橫向可滑快篩膠囊（不折多行、不吃掉首屏） */}
      <div
        role="group"
        aria-label="常用快速篩選"
        className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {isD1Mode && (
          <>
            <button
              type="button"
              className={chipClass(currentLifecycle === 'active')}
              onClick={() => onUpdateFilters({ lifecycle: 'active' })}
            >
              當期
            </button>
            <button
              type="button"
              className={chipClass(currentLifecycle === 'archived')}
              onClick={() => onUpdateFilters({ lifecycle: 'archived', dueMissing: false })}
            >
              已封存
            </button>
          </>
        )}
        <button
          type="button"
          className={chipClass(activeCount === 0)}
          onClick={onResetAll}
        >
          全部
        </button>
        <button
          type="button"
          className={chipClass(filters.status === '訂單確認中')}
          onClick={() =>
            onUpdateFilters({ status: filters.status === '訂單確認中' ? '所有狀態' : '訂單確認中' })
          }
        >
          確認中
        </button>
        <button
          type="button"
          className={chipClass(filters.status === '已抄單')}
          onClick={() =>
            onUpdateFilters({ status: filters.status === '已抄單' ? '所有狀態' : '已抄單' })
          }
        >
          已抄單
        </button>
        <button
          type="button"
          className={chipClass(filters.paymentStatus === '未收費')}
          onClick={() =>
            onUpdateFilters({ paymentStatus: filters.paymentStatus === '未收費' ? '所有付款狀態' : '未收費' })
          }
        >
          未收費
        </button>
        <button
          type="button"
          className={cn(chipClass(isCurrentPeriod), 'inline-flex items-center gap-1')}
          onClick={() =>
            onUpdateFilters({
              dueMissing: false,
              dateRange: isCurrentPeriod
                ? { startDate: undefined, endDate: undefined }
                : { startDate: currentPeriod.startDate, endDate: currentPeriod.endDate },
            })
          }
        >
          <Calendar className="h-3.5 w-3.5" />
          本週三～六
        </button>
        {isD1Mode && (missingDueDateCount > 0 || filters.dueMissing) && (
          <button
            type="button"
            className={cn(
              chipClass(Boolean(filters.dueMissing)),
              !filters.dueMissing && 'border-amber-400 bg-amber-50 text-amber-950 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200',
              'inline-flex items-center gap-1',
            )}
            onClick={() =>
              onUpdateFilters({
                lifecycle: 'active',
                dueMissing: !filters.dueMissing,
                dateRange: { startDate: undefined, endDate: undefined },
              })
            }
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            無日期單（{missingDueDateCount}）
          </button>
        )}
      </div>
    </div>
  );
};

interface OrderActiveFilterChipsProps {
  filters: FilterCriteria;
  onUpdateFilters: (patch: Partial<FilterCriteria>) => void;
  onResetAll: () => void;
}

/**
 * 收合進階篩選時顯示已啟用條件，點 × 可單獨移除
 */
export const OrderActiveFilterChips: React.FC<OrderActiveFilterChipsProps> = ({
  filters,
  onUpdateFilters,
  onResetAll,
}) => {
  const chips: Array<{ key: string; label: string; onClear: () => void }> = [];

  if (isMeaningfulFilterValue(filters.status, '所有狀態')) {
    chips.push({
      key: 'status',
      label: `狀態：${filters.status}`,
      onClear: () => onUpdateFilters({ status: '所有狀態' }),
    });
  }
  if (isMeaningfulFilterValue(filters.deliveryMethod, '所有配送方式')) {
    chips.push({
      key: 'delivery',
      label: `配送：${filters.deliveryMethod}`,
      onClear: () => onUpdateFilters({ deliveryMethod: '所有配送方式' }),
    });
  }
  if (isMeaningfulFilterValue(filters.paymentStatus, '所有付款狀態')) {
    chips.push({
      key: 'payment',
      label: `款項：${filters.paymentStatus}`,
      onClear: () => onUpdateFilters({ paymentStatus: '所有付款狀態' }),
    });
  }
  if (filters.dateRange?.startDate || filters.dateRange?.endDate) {
    chips.push({
      key: 'date',
      label: `日期：${filters.dateRange.startDate || '不限'}～${filters.dateRange.endDate || '不限'}`,
      onClear: () => onUpdateFilters({ dateRange: { startDate: undefined, endDate: undefined } }),
    });
  }
  if (filters.dueMissing) {
    chips.push({
      key: 'dueMissing',
      label: '僅看無到貨日訂單',
      onClear: () => onUpdateFilters({ dueMissing: false }),
    });
  }
  if (filters.orderType) {
    const typeLabels: Record<string, string> = { normal: '一般單', reship: '補寄單', legacy_import: '歷史匯入' };
    chips.push({
      key: 'orderType',
      label: `類型：${typeLabels[filters.orderType] || filters.orderType}`,
      onClear: () => onUpdateFilters({ orderType: '' }),
    });
  }
  if (filters.search && filters.search.trim() !== '') {
    chips.push({
      key: 'search',
      label: `關鍵字：${filters.search.trim()}`,
      onClear: () => onUpdateFilters({ search: '' }),
    });
  }

  if (chips.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-2">
      {chips.map((chip) => (
        <Badge
          key={chip.key}
          variant="secondary"
          className="min-h-9 gap-1.5 pl-3 pr-1 text-xs font-normal sm:min-h-7 sm:pl-2.5"
        >
          <span>{chip.label}</span>
          <button
            type="button"
            aria-label={`移除條件 ${chip.label}`}
            onClick={chip.onClear}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full hover:bg-foreground/10 sm:h-6 sm:w-6"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </Badge>
      ))}
      <button
        type="button"
        onClick={onResetAll}
        className="ml-1 min-h-11 px-2 text-xs font-medium text-primary underline-offset-2 hover:underline"
      >
        清除全部
      </button>
    </div>
  );
};

interface OrderMobileMoreMenuProps {
  duplicateCount: number;
  selectedCount: number;
  isD1Mode?: boolean;
  mirrorRefreshTrigger?: number;
  onDuplicateOrdersClick: () => void;
  onPrintSelected: () => void;
  onDownloadBlackCatXls: () => void;
  onDownloadQuickStoreXlsx: () => void;
}

/**
 * 手機端「⋯ 更多」收合動作選單：將黑貓／7-11 匯出、列印、重複檢查與鏡像狀態收起釋放首屏空間
 */
export const OrderMobileMoreMenu: React.FC<OrderMobileMoreMenuProps> = ({
  duplicateCount,
  selectedCount,
  isD1Mode = false,
  mirrorRefreshTrigger = 0,
  onDuplicateOrdersClick,
  onPrintSelected,
  onDownloadBlackCatXls,
  onDownloadQuickStoreXlsx,
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="relative h-11 min-h-[44px] gap-1 px-3 text-sm"
        aria-label="更多匯出與列印工具"
      >
        <MoreHorizontal className="h-4 w-4" />
        <span>更多</span>
        {duplicateCount > 0 && (
          <span
            aria-label={`有 ${duplicateCount} 筆重複訂單`}
            className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-200 px-1 text-[10px] font-bold text-amber-950 dark:bg-amber-800 dark:text-amber-50 tabular-nums"
          >
            {duplicateCount}
          </span>
        )}
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-64">
      <DropdownMenuLabel>匯出、列印與檢查</DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem className="min-h-11 cursor-pointer gap-2" onClick={onDuplicateOrdersClick}>
        <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
        <span>檢查重複訂單（{duplicateCount}）</span>
      </DropdownMenuItem>
      <DropdownMenuItem className="min-h-11 cursor-pointer gap-2" onClick={onPrintSelected}>
        <Printer className="h-4 w-4 text-orange-600 dark:text-orange-400" />
        <span>列印已選訂單{selectedCount > 0 ? `（${selectedCount}）` : ''}</span>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem className="min-h-11 cursor-pointer gap-2" onClick={onDownloadBlackCatXls}>
        <Download className="h-4 w-4 text-blue-600 dark:text-blue-400" />
        <span>匯出黑貓宅配單</span>
      </DropdownMenuItem>
      <DropdownMenuItem className="min-h-11 cursor-pointer gap-2" onClick={onDownloadQuickStoreXlsx}>
        <Download className="h-4 w-4 text-green-600 dark:text-emerald-400" />
        <span>匯出 7-11 快速到店單</span>
      </DropdownMenuItem>
      {isD1Mode && (
        <>
          <DropdownMenuSeparator />
          <div className="px-2 py-1.5">
            <SheetsMirrorBadge variant="menu" refreshTrigger={mirrorRefreshTrigger} />
          </div>
        </>
      )}
    </DropdownMenuContent>
  </DropdownMenu>
);
