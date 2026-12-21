import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
  Search,
  X,
} from 'lucide-react';
import { FilterCriteria } from '@/types/filters';
import { getDeliveryPeriodRange } from '@/utils/deliveryPeriod';
import { countActiveOrderFilters, isMeaningfulFilterValue } from '@/utils/orderFilterUtils';
import { cn } from '@/lib/utils';

interface OrderCopilotQuickBarProps {
  filters: FilterCriteria;
  onUpdateFilters: (patch: Partial<FilterCriteria>) => void;
  onResetAll: () => void;
}

/**
 * 現場副駕駛頂部快速列：常駐 16px 搜尋框 + 單行橫滑快篩膠囊
 */
export const OrderCopilotQuickBar: React.FC<OrderCopilotQuickBarProps> = ({
  filters,
  onUpdateFilters,
  onResetAll,
}) => {
  const [searchInput, setSearchInput] = useState(filters.search || '');
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSearchInput(filters.search || '');
  }, [filters.search]);

  // 鍵盤快捷鍵：按 / 快速聚焦搜尋框（焦點已在輸入控制項內時不干擾）
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const currentPeriod = getDeliveryPeriodRange(new Date(), 'current');
  const isCurrentPeriod =
    filters.dateRange?.startDate === currentPeriod.startDate &&
    filters.dateRange?.endDate === currentPeriod.endDate;
  const activeCount = countActiveOrderFilters(filters);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateFilters({ search: searchInput.trim() });
  };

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
      <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchInputRef}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="快搜訂單編號、姓名或電話（按 / 聚焦）"
            aria-label="快速搜尋訂單"
            className="h-11 pl-9 pr-10 text-base sm:h-9 sm:text-sm"
          />
          {searchInput !== '' && (
            <button
              type="button"
              aria-label="清除快速搜尋"
              onClick={() => {
                setSearchInput('');
                onUpdateFilters({ search: '' });
              }}
              className="absolute right-0.5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground sm:h-8 sm:w-8"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <Button type="submit" variant="secondary" className="h-11 shrink-0 px-3.5 sm:h-9">
          搜尋
        </Button>
      </form>

      {/* 單行橫向可滑快篩膠囊（不折多行、不吃掉首屏） */}
      <div
        role="group"
        aria-label="常用快速篩選"
        className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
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
              dateRange: isCurrentPeriod
                ? { startDate: undefined, endDate: undefined }
                : { startDate: currentPeriod.startDate, endDate: currentPeriod.endDate },
            })
          }
        >
          <Calendar className="h-3.5 w-3.5" />
          本週三～六
        </button>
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
        className="ml-1 text-xs font-medium text-primary underline-offset-2 hover:underline"
      >
        清除全部
      </button>
    </div>
  );
};

interface OrderMobileMoreMenuProps {
  duplicateCount: number;
  selectedCount: number;
  onDuplicateOrdersClick: () => void;
  onPrintSelected: () => void;
  onDownloadBlackCatXls: () => void;
  onDownloadQuickStoreXlsx: () => void;
}

/**
 * 手機端「⋯ 更多」收合動作選單：將黑貓／7-11 匯出、列印與重複檢查收起釋放首屏空間
 */
export const OrderMobileMoreMenu: React.FC<OrderMobileMoreMenuProps> = ({
  duplicateCount,
  selectedCount,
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
            className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white tabular-nums"
          >
            {duplicateCount}
          </span>
        )}
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-56">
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
    </DropdownMenuContent>
  </DropdownMenu>
);
