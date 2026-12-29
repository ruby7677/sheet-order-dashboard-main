import { FilterCriteria } from '@/types/filters';

export const isMeaningfulFilterValue = (value: string | undefined, allLabel: string) =>
  Boolean(value && value !== '' && value !== allLabel);

export const countActiveOrderFilters = (filters: FilterCriteria): number => {
  let count = 0;
  if (isMeaningfulFilterValue(filters.status, '所有狀態')) count += 1;
  if (isMeaningfulFilterValue(filters.deliveryMethod, '所有配送方式')) count += 1;
  if (isMeaningfulFilterValue(filters.paymentStatus, '所有付款狀態')) count += 1;
  if (filters.dateRange?.startDate || filters.dateRange?.endDate) count += 1;
  if (filters.dueMissing) count += 1;
  if (filters.orderType) count += 1;
  if (filters.search && filters.search.trim() !== '') count += 1;
  return count;
};
