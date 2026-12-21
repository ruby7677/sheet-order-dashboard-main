import React, { useState, useEffect } from 'react';
import StatCard from './StatCard';
import { fetchOrderStats } from '@/services/orderService';
import { OrderStats } from '@/types/order';
import { FilterCriteria } from '@/types/filters';

interface DashboardProps {
  refreshTrigger?: number;
  compact?: boolean;
  filters?: FilterCriteria;
}

const Dashboard: React.FC<DashboardProps> = ({ refreshTrigger = 0, compact = false, filters }) => {
  const [stats, setStats] = useState<OrderStats>({
    total: 0,
    pending: 0,
    processing: 0,
    completed: 0,
    canceled: 0,
    unpaid: 0,
    totalAmount: 0,
    totalRadishCake: 0,
    totalTaroCake: 0,
    totalHKRadishCake: 0,
    totaltest: 0,
  });

  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState('');
  const [hasLoadedStats, setHasLoadedStats] = useState(false);

  const loadStats = async (isStale: () => boolean) => {
    setLoading(true);
    setLoadError('');

    try {
      const data = await fetchOrderStats(filters);
      if (isStale()) return;
      setStats(data);
      setHasLoadedStats(true);
    } catch (error) {
      if (isStale()) return;
      if (error instanceof Error && error.name === 'AbortError') return;
      setLoadError(error instanceof Error ? error.message : '訂單統計目前無法讀取，請重新載入。');
    } finally {
      if (!isStale()) setLoading(false);
    }
  };

  const filtersKey = JSON.stringify(filters ?? {});
  useEffect(() => {
    let stale = false;
    void loadStats(() => stale);
    return () => {
      stale = true;
    };
  }, [refreshTrigger, filtersKey]);

  const formatAmount = (amount: number): string =>
    new Intl.NumberFormat('zh-TW', {
      style: 'currency',
      currency: 'TWD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(amount);

  const statValue = (value: string | number) =>
    loading ? '...' : loadError && !hasLoadedStats ? '—' : value;

  const statsGrid = (
    <div className="space-y-3">
      {loadError && (
        <p role="alert" className="text-sm text-destructive">
          訂單統計載入失敗，以下保留上次成功資料：{loadError}
        </p>
      )}

      {/* 區塊一：訂單與收款概覽（克制中性卡片＋語意圓點，與 StatusBadge 色彩完全一致） */}
      <div className="space-y-1.5">
        <div className="text-xs font-medium text-muted-foreground">訂單與收款概覽</div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          <StatCard
            title="總訂單數"
            value={statValue(stats.total)}
            compact
            dotClassName="bg-slate-500 dark:bg-slate-400"
          />
          <StatCard
            title="訂單確認中"
            value={statValue(stats.pending)}
            compact
            dotClassName="bg-[var(--color-status-pending-dot)]"
            valueClassName="text-[var(--color-status-pending-fg)]"
          />
          <StatCard
            title="已抄單"
            value={statValue(stats.processing)}
            compact
            dotClassName="bg-[var(--color-status-processing-dot)]"
            valueClassName="text-[var(--color-status-processing-fg)]"
          />
          <StatCard
            title="已出貨"
            value={statValue(stats.completed)}
            compact
            dotClassName="bg-[var(--color-status-completed-dot)]"
            valueClassName="text-[var(--color-status-completed-fg)]"
          />
          <StatCard
            title="取消訂單"
            value={statValue(stats.canceled)}
            compact
            dotClassName="bg-[var(--color-status-canceled-dot)]"
            valueClassName="text-[var(--color-status-canceled-fg)]"
          />
          <StatCard
            title="未收費"
            value={statValue(stats.unpaid)}
            compact
            dotClassName="bg-amber-500 dark:bg-amber-400"
          />
          <StatCard
            title="總金額"
            value={statValue(formatAmount(stats.totalAmount))}
            compact
            className="col-span-2 bg-muted/40 sm:col-span-2 lg:col-span-1"
            dotClassName="bg-primary"
            valueClassName="text-primary"
          />
        </div>
      </div>

      {/* 區塊二：主力品項製作總量 */}
      <div className="space-y-1.5">
        <div className="text-xs font-medium text-muted-foreground">主力品項數量</div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <StatCard
            title="原味蘿蔔糕"
            value={statValue(stats.totalRadishCake)}
            compact
            dotClassName="bg-stone-400 dark:bg-stone-500"
          />
          <StatCard
            title="芋頭粿"
            value={statValue(stats.totalTaroCake)}
            compact
            dotClassName="bg-violet-500 dark:bg-violet-400"
          />
          <StatCard
            title="台式鹹蘿蔔糕"
            value={statValue(stats.totalHKRadishCake)}
            compact
            dotClassName="bg-amber-600 dark:bg-amber-400"
          />
          <StatCard
            title="鳳梨豆腐乳"
            value={statValue(stats.totaltest)}
            compact
            dotClassName="bg-yellow-500 dark:bg-yellow-400"
          />
        </div>
      </div>
    </div>
  );

  if (compact) {
    return statsGrid;
  }

  return (
    <div className="mb-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-semibold text-foreground">訂單統計</h2>
        {loading && <div className="text-sm text-muted-foreground">更新中...</div>}
      </div>
      {statsGrid}
    </div>
  );
};

export default Dashboard;
