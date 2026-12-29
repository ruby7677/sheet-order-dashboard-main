import React, { useState, useImperativeHandle, forwardRef, useId, useEffect } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { format } from 'date-fns';
import { Calendar as CalendarIcon, Search, X } from 'lucide-react';

import { FilterCriteria } from '@/types/filters';
import { getDeliveryPeriodRange, DeliveryPeriodShortcut } from '@/utils/deliveryPeriod';

interface OrderFiltersProps {
  onFilterChange: (filters: Partial<FilterCriteria>) => void;
  /** 可選外部同步值（供現場副駕駛快篩膠囊與 Active Filter Chips 雙向同步） */
  value?: FilterCriteria;
  /** 搭配頂部常駐快搜列時隱藏重複搜尋欄位 */
  hideSearch?: boolean;
}

export interface OrderFiltersRef {
  resetFilters: () => void;
}

const parseLocalDate = (iso?: string): Date | undefined => {
  if (!iso) return undefined;
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return undefined;
  return new Date(parts[0], parts[1] - 1, parts[2]);
};

const OrderFilters = forwardRef<OrderFiltersRef, OrderFiltersProps>(({ onFilterChange, value, hideSearch = false }, ref) => {
  const [status, setStatus] = useState<string>('所有狀態');
  const [deliveryMethod, setDeliveryMethod] = useState<string>('所有配送方式');
  const [paymentStatus, setPaymentStatus] = useState<string>('所有付款狀態');
  const [startDate, setStartDate] = useState<Date | undefined>(undefined);
  const [endDate, setEndDate] = useState<Date | undefined>(undefined);
  const [search, setSearch] = useState<string>('');
  const componentId = useId();
  const statusId = `order-status-${componentId}`;
  const deliveryMethodId = `order-delivery-${componentId}`;
  const paymentStatusId = `order-payment-${componentId}`;
  const startDateId = `order-start-date-${componentId}`;
  const endDateId = `order-end-date-${componentId}`;
  const searchId = `order-search-${componentId}`;

  useEffect(() => {
    if (!value) return;
    setStatus(value.status && value.status !== '' ? value.status : '所有狀態');
    setDeliveryMethod(value.deliveryMethod && value.deliveryMethod !== '' ? value.deliveryMethod : '所有配送方式');
    setPaymentStatus(value.paymentStatus && value.paymentStatus !== '' ? value.paymentStatus : '所有付款狀態');
    setStartDate(parseLocalDate(value.dateRange?.startDate));
    setEndDate(parseLocalDate(value.dateRange?.endDate));
    setSearch(value.search ?? '');
  }, [value]);

  const updateAllFilters = (updates: Partial<{
    status: string;
    deliveryMethod: string;
    paymentStatus: string;
    startDate: Date | undefined;
    endDate: Date | undefined;
    search: string;
  }>) => {
    const hasUpdate = (key: keyof typeof updates) => Object.prototype.hasOwnProperty.call(updates, key);

    if (hasUpdate('status')) setStatus(updates.status!);
    if (hasUpdate('deliveryMethod')) setDeliveryMethod(updates.deliveryMethod!);
    if (hasUpdate('paymentStatus')) setPaymentStatus(updates.paymentStatus!);
    if (hasUpdate('startDate')) setStartDate(updates.startDate);
    if (hasUpdate('endDate')) setEndDate(updates.endDate);
    if (hasUpdate('search')) setSearch(updates.search!);

    const newStatus = hasUpdate('status') ? updates.status! : status;
    const newDeliveryMethod = hasUpdate('deliveryMethod') ? updates.deliveryMethod! : deliveryMethod;
    const newPaymentStatus = hasUpdate('paymentStatus') ? updates.paymentStatus! : paymentStatus;
    const newStartDate = hasUpdate('startDate') ? updates.startDate : startDate;
    const newEndDate = hasUpdate('endDate') ? updates.endDate : endDate;
    const newSearch = hasUpdate('search') ? updates.search! : search;

    const dateRange = {
      startDate: newStartDate ? format(newStartDate, 'yyyy-MM-dd') : undefined,
      endDate: newEndDate ? format(newEndDate, 'yyyy-MM-dd') : undefined,
    };

    const dateChanged = hasUpdate('startDate') || hasUpdate('endDate');
    onFilterChange({
      status: newStatus,
      deliveryMethod: newDeliveryMethod,
      paymentStatus: newPaymentStatus,
      dateRange,
      ...(dateChanged && (newStartDate || newEndDate) ? { dueMissing: false } : {}),
      search: newSearch,
    });
  };

  const applyDeliveryPeriod = (period: DeliveryPeriodShortcut) => {
    const range = getDeliveryPeriodRange(new Date(), period);
    const [startYear, startMonth, startDay] = range.startDate.split('-').map(Number);
    const [endYear, endMonth, endDay] = range.endDate.split('-').map(Number);
    updateAllFilters({
      startDate: new Date(startYear, startMonth - 1, startDay),
      endDate: new Date(endYear, endMonth - 1, endDay),
    });
  };

  const clearDateRange = () => {
    updateAllFilters({ startDate: undefined, endDate: undefined });
  };

  const resetAllFilters = () => {
    setStatus('所有狀態');
    setDeliveryMethod('所有配送方式');
    setPaymentStatus('所有付款狀態');
    setStartDate(undefined);
    setEndDate(undefined);
    setSearch('');

    onFilterChange({
      status: '所有狀態',
      deliveryMethod: '所有配送方式',
      paymentStatus: '所有付款狀態',
      dateRange: { startDate: undefined, endDate: undefined },
      dueMissing: false,
      orderType: '',
      search: '',
    });
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    updateAllFilters({ search });
  };

  useImperativeHandle(ref, () => ({
    resetFilters: resetAllFilters,
  }));

  return (
    <div className="space-y-3">
      {(startDate || endDate) && (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={clearDateRange}
            className="h-11 px-3 text-xs text-muted-foreground hover:text-destructive transition-colors sm:h-7 sm:px-2"
          >
            <X className="h-3.5 w-3.5 mr-1" />
            清除日期
          </Button>
        </div>
      )}

      {/* 第一行：狀態、配送方式、付款狀態 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-1">
          <label htmlFor={statusId} className="text-xs font-medium text-muted-foreground">訂單狀態</label>
          <Select value={status} onValueChange={(v) => updateAllFilters({ status: v })}>
            <SelectTrigger id={statusId} className="h-11 text-base sm:h-9 sm:text-sm">
              <SelectValue placeholder="所有狀態" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="所有狀態">所有狀態</SelectItem>
              <SelectItem value="訂單確認中">訂單確認中</SelectItem>
              <SelectItem value="已抄單">已抄單</SelectItem>
              <SelectItem value="已出貨">已出貨</SelectItem>
              <SelectItem value="取消訂單">取消訂單</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <label htmlFor={deliveryMethodId} className="text-xs font-medium text-muted-foreground">配送方式</label>
          <Select value={deliveryMethod} onValueChange={(v) => updateAllFilters({ deliveryMethod: v })}>
            <SelectTrigger id={deliveryMethodId} className="h-11 text-base sm:h-9 sm:text-sm">
              <SelectValue placeholder="所有配送方式" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="所有配送方式">所有配送方式</SelectItem>
              <SelectItem value="7-11門市">7-11門市</SelectItem>
              <SelectItem value="宅配到府">宅配到府</SelectItem>
              <SelectItem value="門市取貨">門市取貨</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <label htmlFor={paymentStatusId} className="text-xs font-medium text-muted-foreground">付款狀態</label>
          <Select value={paymentStatus} onValueChange={(v) => updateAllFilters({ paymentStatus: v })}>
            <SelectTrigger id={paymentStatusId} className="h-11 text-base sm:h-9 sm:text-sm">
              <SelectValue placeholder="所有付款狀態" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="所有付款狀態">所有付款狀態</SelectItem>
              <SelectItem value="未收費">未收費</SelectItem>
              <SelectItem value="已收費">已收費</SelectItem>
              <SelectItem value="待轉帳">待轉帳</SelectItem>
              <SelectItem value="未全款">未全款</SelectItem>
              <SelectItem value="特殊">特殊</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* 第二行：日期區間（與選配搜尋） */}
      <div className="space-y-2">
        <div className="text-xs font-medium text-muted-foreground">
          {hideSearch ? '配送／到貨日期區間' : '配送／到貨日期區間與搜尋'}
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="配送／到貨日期快捷篩選">
          <Button type="button" variant="outline" size="sm" className="h-11 px-3 sm:h-8" onClick={() => applyDeliveryPeriod('previous')}>
            上週三～六
          </Button>
          <Button type="button" variant="outline" size="sm" className="h-11 px-3 sm:h-8" onClick={() => applyDeliveryPeriod('current')}>
            本週三～六
          </Button>
          <Button type="button" variant="outline" size="sm" className="h-11 px-3 sm:h-8" onClick={() => applyDeliveryPeriod('next')}>
            下週三～六
          </Button>
        </div>
        <div className={`grid grid-cols-1 gap-2 ${hideSearch ? 'sm:grid-cols-2' : 'lg:grid-cols-3'}`}>
          <div className="space-y-1">
            <label htmlFor={startDateId} className="text-xs font-medium text-muted-foreground">開始日期</label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  id={startDateId}
                  aria-label="開始配送／到貨日期"
                  className="h-11 w-full justify-start text-left font-normal text-base hover:bg-accent hover:text-accent-foreground sm:h-9 sm:text-sm"
                >
                  <CalendarIcon className="mr-2 h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  {startDate ? format(startDate, 'yyyy-MM-dd') : '開始日期'}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={startDate}
                  onSelect={(d) => updateAllFilters({ startDate: d })}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
          </div>

          <div className="space-y-1">
            <label htmlFor={endDateId} className="text-xs font-medium text-muted-foreground">結束日期</label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  id={endDateId}
                  aria-label="結束配送／到貨日期"
                  className="h-11 w-full justify-start text-left font-normal text-base hover:bg-accent hover:text-accent-foreground sm:h-9 sm:text-sm"
                >
                  <CalendarIcon className="mr-2 h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  {endDate ? format(endDate, 'yyyy-MM-dd') : '結束日期'}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={endDate}
                  onSelect={(d) => updateAllFilters({ endDate: d })}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
          </div>

          {!hideSearch && (
            <div className="space-y-1">
              <label htmlFor={searchId} className="text-xs font-medium text-muted-foreground">搜尋訂單</label>
              <form onSubmit={handleSearch} className="flex gap-1.5">
                <Input
                  id={searchId}
                  placeholder="搜尋訂單編號、識別碼、姓名或電話"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="h-11 flex-1 text-base sm:h-9 sm:text-sm"
                />
                {search !== '' && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label="清除搜尋"
                    onClick={() => {
                      setSearch('');
                      updateAllFilters({ search: '' });
                    }}
                    className="h-11 w-11 px-2 sm:h-9 sm:w-9"
                  >
                    <X className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  </Button>
                )}
                <Button
                  type="submit"
                  variant="outline"
                  size="sm"
                  aria-label="套用搜尋"
                  className="h-11 w-11 px-2 hover:bg-primary/10 sm:h-9 sm:w-9"
                >
                  <Search className="h-4 w-4 text-primary sm:h-3.5 sm:w-3.5" />
                </Button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

OrderFilters.displayName = 'OrderFilters';

export default OrderFilters;
