import { AlertTriangle, Users, X } from 'lucide-react';
import type { CustomerFilterCriteria } from '@/types/customer';
import CompactControlPanel from './CompactControlPanel';
import CustomerDashboard from './CustomerDashboard';
import CustomerFilters from './CustomerFilters';
import QuickSearch from './QuickSearch';
import { Button } from './ui/button';
import { cn } from '@/lib/utils';

interface Props {
  filters: CustomerFilterCriteria;
  total: number;
  refreshTrigger: number;
  resetKey: number;
  isD1Mode?: boolean;
  invalidPhoneCount?: number;
  onChange: (patch: CustomerFilterCriteria) => void;
  onReset: () => void;
  onRefresh: () => void;
}

export default function CustomerControls({
  filters, total, refreshTrigger, resetKey, isD1Mode = false, invalidPhoneCount = 0, onChange, onReset, onRefresh,
}: Props) {
  const chips: [keyof CustomerFilterCriteria, string][] = [];
  if (filters.search) chips.push(['search', '關鍵字：' + filters.search]);
  if (filters.tag) chips.push(['tag', '標籤：' + filters.tag]);
  if (filters.region) chips.push(['region', '地區：' + filters.region]);
  if (filters.purchasedItem) chips.push(['purchasedItem', '商品：' + filters.purchasedItem]);
  if (filters.purchaseCount) {
    const count = filters.purchaseCount === '5+' ? '超過 5' : filters.purchaseCount;
    chips.push(['purchaseCount', '購買 ' + count + ' 次']);
  }
  const activeTab = filters.tab ?? 'linked';
  const tabClass = (active: boolean) => cn(
    'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors sm:h-8 sm:px-3 sm:text-xs',
    active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-foreground hover:bg-accent',
  );

  return (
    <CompactControlPanel
      itemType="客戶"
      totalItems={total}
      selectedCount={0}
      actionButtons={null}
      onRefresh={onRefresh}
      onResetFilters={onReset}
      statsComponent={<CustomerDashboard refreshTrigger={refreshTrigger} compact />}
      filtersComponent={<CustomerFilters value={filters} onFilterChange={onChange} refreshTrigger={refreshTrigger} isD1Mode={isD1Mode} />}
      quickBar={
        <div className="space-y-2">
          <QuickSearch key={resetKey} label="快速搜尋客戶" placeholder="快搜姓名、電話或地址（按 / 聚焦）"
            value={filters.search ?? ''} onSearch={search => onChange({ search })} />
          {isD1Mode && (
            <div role="tablist" aria-label="客戶分頁" className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'linked'}
                className={tabClass(activeTab === 'linked')}
                onClick={() => onChange({ tab: 'linked' })}
              >
                <Users className="h-3.5 w-3.5" />
                已建檔客戶
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'invalid_phone'}
                className={tabClass(activeTab === 'invalid_phone')}
                onClick={() => onChange({ tab: 'invalid_phone', tag: undefined })}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                無效電話紀錄（{invalidPhoneCount}）
              </button>
            </div>
          )}
        </div>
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
