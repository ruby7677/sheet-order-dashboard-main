import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { RefreshCw, AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import {
  fetchSheetsMirrorStatus,
  triggerSheetsMirrorSync,
  type SheetsMirrorStatusEnvelope,
} from '@/services/d1AdminService';
import { useToast } from '@/hooks/use-toast';

interface SheetsMirrorBadgeProps {
  refreshTrigger?: number;
  variant?: 'inline' | 'menu';
}

const formatTaipeiShort = (iso: string | null): string => {
  if (!iso) return '尚未同步';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  return new Date(ts).toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
};

const SheetsMirrorBadge: React.FC<SheetsMirrorBadgeProps> = ({
  refreshTrigger = 0,
  variant = 'inline',
}) => {
  const [state, setState] = useState<SheetsMirrorStatusEnvelope | null>(null);
  const [syncing, setSyncing] = useState(false);
  const { toast } = useToast();

  const loadStatus = useCallback(async () => {
    try {
      const next = await fetchSheetsMirrorStatus();
      setState(next);
    } catch {
      // Non-fatal: keep previous badge state if status endpoint temporarily fails.
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus, refreshTrigger]);

  if (!state || !state.d1Enabled) return null;

  const data = state.data;
  const handleSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await triggerSheetsMirrorSync();
      toast({
        title: '鏡像同步完成',
        description: res.message || 'Google Sheets 當期訂單鏡像已更新',
      });
      await loadStatus();
    } catch (error) {
      toast({
        title: '鏡像同步失敗',
        description: error instanceof Error ? error.message : '請稍後再試',
        variant: 'destructive',
      });
      await loadStatus();
    } finally {
      setSyncing(false);
    }
  };

  let label = '鏡像未啟用';
  let badgeVariant: 'secondary' | 'destructive' | 'outline' = 'secondary';
  let icon = <Clock className="h-3 w-3" />;

  if (state.mirrorEnabled && data) {
    if (data.lease_active) {
      label = 'Sheets 同步中…';
      badgeVariant = 'outline';
      icon = <RefreshCw className="h-3 w-3 animate-spin" />;
    } else if (data.consecutive_failures > 0) {
      label = `Sheets 待重試（失敗 ${data.consecutive_failures} 次）`;
      badgeVariant = 'destructive';
      icon = <AlertTriangle className="h-3 w-3" />;
    } else if (data.pending) {
      label = `Sheets 待同步（v${data.synced_version}/${data.desired_version}）`;
      badgeVariant = 'outline';
      icon = <Clock className="h-3 w-3 text-amber-600" />;
    } else {
      label = `Sheets 已同步（${data.last_row_count} 筆 · ${formatTaipeiShort(data.last_synced_at)}）`;
      badgeVariant = 'secondary';
      icon = <CheckCircle2 className="h-3 w-3 text-emerald-600" />;
    }
  }

  if (variant === 'menu') {
    return (
      <div
        className="space-y-2 rounded-md border bg-muted/30 p-2"
        data-testid="sheets-mirror-badge-menu"
        title={data?.last_error ? `上次錯誤：${data.last_error}` : 'Google Sheets 單向唯讀鏡像狀態'}
      >
        <div className="flex items-start gap-1.5 text-xs leading-snug text-foreground">
          <span className="mt-0.5 shrink-0">{icon}</span>
          <span className="break-words">{label}</span>
        </div>
        {state.mirrorEnabled && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 w-full text-xs"
            disabled={syncing}
            onClick={() => void handleSync()}
          >
            <RefreshCw className={`mr-1 h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? '同步中…' : '立即同步 Sheets'}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      data-testid="sheets-mirror-badge"
      title={data?.last_error ? `上次錯誤：${data.last_error}` : 'Google Sheets 單向唯讀鏡像狀態'}
    >
      <Badge variant={badgeVariant} className="gap-1 px-2 py-1 text-xs font-normal">
        {icon}
        <span>{label}</span>
      </Badge>
      {state.mirrorEnabled && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 px-2.5 text-xs"
          disabled={syncing}
          onClick={() => void handleSync()}
        >
          <RefreshCw className={`mr-1 h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? '同步中…' : '同步 Sheets'}
        </Button>
      )}
    </div>
  );
};

export default SheetsMirrorBadge;
