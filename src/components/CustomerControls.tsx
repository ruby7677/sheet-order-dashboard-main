import { X } from 'lucide-react';
import type { CustomerFilterCriteria } from '@/types/customer';
import CompactControlPanel from './CompactControlPanel';
import CustomerDashboard from './CustomerDashboard';
import CustomerFilters from './CustomerFilters';
import QuickSearch from './QuickSearch';
import { Button } from './ui/button';

interface Props {
  filters: CustomerFilterCriteria;
  total: number;
  refreshTrigger: number;
  resetKey: number;
  onChange: (patch: CustomerFilterCriteria) => void;
  onReset: () => void;
  onRefresh: () => void;
}

export default function CustomerControls({
  filters, total, refreshTrigger, resetKey, onChange, onReset, onRefresh,
}: Props) {
  const chips: [keyof CustomerFilterCriteria, string][] = [];
  if (filters.search) chips.push(['search', '關鍵字：' + filters.search]);
  if (filters.region) chips.push(['region', '地區：' + filters.region]);
  if (filters.purchasedItem) chips.push(['purchasedItem', '商品：' + filters.purchasedItem]);
  if (filters.purchaseCount) {
    const count = filters.purchaseCount === '5+' ? '超過 5' : filters.purchaseCount;
    chips.push(['purchaseCount', '購買 ' + count + ' 次']);
  }

  return (
    <CompactControlPanel
      itemType="客戶"
      totalItems={total}
      selectedCount={0}
      actionButtons={null}
      onRefresh={onRefresh}
      onResetFilters={onReset}
      statsComponent={<CustomerDashboard refreshTrigger={refreshTrigger} compact />}
      filtersComponent={<CustomerFilters value={filters} onFilterChange={onChange} refreshTrigger={refreshTrigger} />}
      quickBar={
        <QuickSearch key={resetKey} label="快速搜尋客戶" placeholder="快搜姓名、電話或地址（按 / 聚焦）"
          value={filters.search ?? ''} onSearch={search => onChange({ search })} />
      }
      activeFilterCount={chips.length}
      activeFilterChips={chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {chips.map(([key, label]) => (
            <Button key={key} variant="secondary" aria-label={'清除' + label}
              className="h-11 max-w-full rounded-full px-3 text-xs lg:h-8"
              onClick={() => onChange({ [key]: undefined })}>
              <span className="truncate">{label}</span><X aria-hidden="true" />
            </Button>
          ))}
          <Button variant="ghost" className="h-11 text-xs text-primary lg:h-8" onClick={onReset}>清除全部</Button>
        </div>
      )}
    />
  );
}
