import React, { useState, useEffect } from 'react';
import StatCard from './StatCard';
import { fetchCustomers, getCustomerStats, getLastCustomersMeta } from '../services/customerService';
import { CustomerStats } from '../types/customer';

interface CustomerDashboardProps {
  refreshTrigger?: number;
  compact?: boolean;
}

const CustomerDashboard: React.FC<CustomerDashboardProps> = ({ refreshTrigger = 0, compact = false }) => {
  const [stats, setStats] = useState<CustomerStats>({
    total: 0,
    regions: {},
    purchaseCounts: {
      '1': 0,
      '2-5': 0,
      '5+': 0,
    },
  });
  const [d1Meta, setD1Meta] = useState<{ isD1: boolean; invalidPhoneCount: number }>({
    isD1: false,
    invalidPhoneCount: 0,
  });

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState('');
  const [hasLoadedStats, setHasLoadedStats] = useState(false);
  const [topRegions, setTopRegions] = useState<{ name: string; count: number }[]>([]);

  useEffect(() => {
    let stale = false;
    const loadStats = async (immediate: boolean) => {
      setLoading(true);
      setError('');

      try {
        const customers = await fetchCustomers(undefined, { forceRefresh: immediate });
        if (stale) return;
        const meta = getLastCustomersMeta();
        if (meta.isD1) {
          setD1Meta({ isD1: true, invalidPhoneCount: meta.invalidPhoneCount });
          setStats({
            total: meta.linkedCustomerCount,
            regions: {},
            purchaseCounts: meta.purchaseCountBuckets ?? getCustomerStats(customers).purchaseCounts,
          });
          setTopRegions(meta.topRegion ? [meta.topRegion] : []);
        } else {
          setD1Meta({ isD1: false, invalidPhoneCount: 0 });
          const customerStats = getCustomerStats(customers);
          setStats(customerStats);
          const sortedRegions = Object.entries(customerStats.regions)
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 3);
          setTopRegions(sortedRegions);
        }
        setHasLoadedStats(true);
      } catch (err) {
        if (stale) return;
        setError(err instanceof Error ? err.message : '客戶統計目前無法讀取，請重新載入。');
      } finally {
        if (!stale) setLoading(false);
      }
    };

    void loadStats(refreshTrigger > 0);
    return () => {
      stale = true;
    };
  }, [refreshTrigger]);

  const statValue = (value: string | number) =>
    loading ? '...' : error && !hasLoadedStats ? '—' : value;

  const statsGrid = (
    <div className={d1Meta.isD1 ? 'grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6 sm:gap-3' : 'grid grid-cols-2 gap-2 sm:grid-cols-5 sm:gap-3'}>
      <StatCard
        title="總客戶數"
        value={statValue(stats.total)}
        compact
        dotClassName="bg-slate-500 dark:bg-slate-400"
      />
      <StatCard
        title="購買 1 次"
        value={statValue(stats.purchaseCounts['1'])}
        compact
        dotClassName="bg-[var(--color-status-pending-dot)]"
      />
      <StatCard
        title="購買 2-5 次"
        value={statValue(stats.purchaseCounts['2-5'])}
        compact
        dotClassName="bg-[var(--color-status-processing-dot)]"
      />
      <StatCard
        title="購買 5 次以上"
        value={statValue(stats.purchaseCounts['5+'])}
        compact
        dotClassName="bg-[var(--color-status-completed-dot)]"
      />
      <StatCard
        title={`主要地區：${topRegions[0]?.name || '無資料'}`}
        value={statValue(topRegions[0]?.count || 0)}
        compact
        className={d1Meta.isD1 ? undefined : 'col-span-2 sm:col-span-1'}
        dotClassName="bg-primary"
      />
      {d1Meta.isD1 && (
        <StatCard
          title="無效電話紀錄"
          value={statValue(d1Meta.invalidPhoneCount)}
          compact
          dotClassName="bg-amber-500"
        />
      )}
    </div>
  );

  if (compact) {
    return (
      <div className="space-y-2">
        {error && <p role="alert" className="text-sm text-destructive">客戶統計載入失敗：{error}</p>}
        {statsGrid}
      </div>
    );
  }

  return (
    <div className="mb-4">
      {error && <p role="alert" className="mb-2 text-sm text-destructive">客戶統計載入失敗：{error}</p>}
      {statsGrid}
    </div>
  );
};

export default CustomerDashboard;
