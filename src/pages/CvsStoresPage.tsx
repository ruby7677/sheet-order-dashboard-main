import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Store,
} from 'lucide-react';
import {
  fetchSharedStoreVersions,
  fetchStoreSyncStatus,
  formatStoreDateTime,
  type SharedStoreVersion,
  type StoreSyncStatus,
} from '@/services/cvsStoresService';
import { StoreUploadSection } from '@/components/cvsStores/StoreUploadSection';
import { SharedVersionsSection } from '@/components/cvsStores/SharedVersionsSection';

const formatBytes = (bytes: unknown): string => {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatRowCount = (rows: unknown): string =>
  typeof rows === 'number' && Number.isFinite(rows) ? `${rows.toLocaleString()} 筆` : '—';

// 其他 code（SHRINK_BLOCKED、MISSING_CITIES、LATEST_UNAVAILABLE…）都視為自動套用被擋或失敗
const AUTO_OK_CODES = ['APPLIED', 'UP_TO_DATE'];

const CvsStoresPage: React.FC = () => {
  const [syncStatus, setSyncStatus] = useState<StoreSyncStatus | null>(null);
  const [syncLoading, setSyncLoading] = useState(true);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [versions, setVersions] = useState<SharedStoreVersion[]>([]);
  const [sharedLoading, setSharedLoading] = useState(true);
  const [sharedError, setSharedError] = useState<string | null>(null);

  const loadSyncStatus = useCallback(async () => {
    setSyncLoading(true);
    setSyncError(null);
    try {
      const data = await fetchStoreSyncStatus();
      setSyncStatus(data);
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : '無法讀取門市同步狀態');
    } finally {
      setSyncLoading(false);
    }
  }, []);

  const loadSharedVersions = useCallback(async () => {
    setSharedLoading(true);
    setSharedError(null);
    try {
      const list = await fetchSharedStoreVersions();
      setVersions(list);
    } catch (error) {
      setSharedError(error instanceof Error ? error.message : '無法讀取共享版本清單');
    } finally {
      setSharedLoading(false);
    }
  }, []);

  const loadAll = useCallback(async () => {
    await Promise.all([loadSyncStatus(), loadSharedVersions()]);
  }, [loadSyncStatus, loadSharedVersions]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  return (
    <div className="bg-background text-foreground">
      <div className="mx-auto w-full max-w-7xl py-1 sm:py-2">
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground">
              <Store className="h-6 w-6" />
              7-11 門市
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              檢視本站使用中的 7-11 門市資料；共享區每週由潮吉站自動更新，本站每天自動套用，必要時可手動上傳 CSV 或套用指定版本。
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => void loadAll()}
            disabled={syncLoading || sharedLoading}
            aria-label="重新載入門市狀態與共享版本"
            className="w-full sm:w-auto"
          >
            <RefreshCw
              className={`mr-2 h-4 w-4 ${syncLoading || sharedLoading ? 'animate-spin' : ''}`}
            />
            重新載入
          </Button>
        </div>

        <div className="space-y-6">
          {/* 1. 目前本站使用中的資料 */}
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle className="flex items-center gap-2 text-lg">
                {syncStatus && !syncStatus.ok ? (
                  <AlertCircle className="h-5 w-5 text-destructive" />
                ) : syncStatus?.externally_modified ? (
                  <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                ) : (
                  <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-emerald-400" />
                )}
                目前本站使用中的資料
              </CardTitle>
              {syncStatus && (
                <Badge
                  variant={
                    !syncStatus.ok
                      ? 'destructive'
                      : syncStatus.externally_modified
                        ? 'secondary'
                        : 'outline'
                  }
                >
                  {!syncStatus.ok
                    ? '狀態異常'
                    : syncStatus.externally_modified
                      ? '外部已異動'
                      : '運作正常'}
                </Badge>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              {syncLoading && !syncStatus && (
                <p role="status" className="text-sm text-muted-foreground">
                  正在讀取目前門市同步狀態…
                </p>
              )}

              {syncError && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertTitle>讀取失敗</AlertTitle>
                  <AlertDescription>{syncError}</AlertDescription>
                </Alert>
              )}

              {syncStatus && !syncStatus.ok && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertTitle>門市同步狀態異常</AlertTitle>
                  <AlertDescription>
                    {syncStatus.status_message || '無法確認目前前台門市資料狀態，請稍後重試。'}
                  </AlertDescription>
                </Alert>
              )}

              {syncStatus && syncStatus.ok && syncStatus.externally_modified && (
                <Alert
                  role="status"
                  className="border-amber-400 bg-amber-50 text-amber-950 [&>svg]:text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-100 dark:[&>svg]:text-amber-400"
                >
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>偵測到外部異動</AlertTitle>
                  <AlertDescription>
                    {syncStatus.status_message ||
                      '目前前台使用中的門市資料與後台最後套用紀錄不一致，建議預覽差異後再決定是否覆蓋。'}
                  </AlertDescription>
                </Alert>
              )}

              {syncStatus &&
                syncStatus.ok &&
                !syncStatus.externally_modified &&
                syncStatus.status_message && (
                  <Alert role="status">
                    <AlertDescription>{syncStatus.status_message}</AlertDescription>
                  </Alert>
                )}

              {syncStatus?.auto_result && (
                <p className="text-sm text-muted-foreground">
                  最近自動檢查：{formatStoreDateTime(syncStatus.auto_result.checked_at_utc)}
                </p>
              )}

              {syncStatus?.auto_result && !AUTO_OK_CODES.includes(syncStatus.auto_result.code) && (
                <Alert
                  role="alert"
                  className="border-amber-400 bg-amber-50 text-amber-950 [&>svg]:text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-100 dark:[&>svg]:text-amber-400"
                >
                  <AlertTriangle className="h-4 w-4" />
                  <AlertDescription>
                    自動套用未完成：{syncStatus.auto_result.message || syncStatus.auto_result.code}
                  </AlertDescription>
                </Alert>
              )}

              {syncStatus && (
                <div className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-lg border p-3">
                    <div className="text-xs text-muted-foreground">目前門市筆數</div>
                    <div className="mt-1 text-lg font-semibold tabular-nums">
                      {formatRowCount(syncStatus.current_rows)}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      檔案大小：{formatBytes(syncStatus.current_bytes)}
                    </div>
                  </div>
                  <div className="rounded-lg border p-3">
                    <div className="text-xs text-muted-foreground">目前套用版本</div>
                    <div className="mt-1 font-mono text-sm font-semibold break-all">
                      {syncStatus.applied_version || '尚未記錄'}
                    </div>
                  </div>
                  <div className="rounded-lg border p-3">
                    <div className="text-xs text-muted-foreground">最後套用時間</div>
                    <div className="mt-1 text-sm font-medium">
                      {formatStoreDateTime(syncStatus.applied_at_utc)}
                    </div>
                  </div>
                  <div className="rounded-lg border p-3">
                    <div className="text-xs text-muted-foreground">最近備份代號</div>
                    <div className="mt-1 font-mono text-sm font-medium break-all">
                      {syncStatus.backup_id || '—'}
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* 2. 手動上傳備援區 */}
          <StoreUploadSection onSaved={loadSharedVersions} />

          {/* 3. 共享版本清單與套用 */}
          <SharedVersionsSection
            versions={versions}
            loading={sharedLoading}
            loadError={sharedError}
            onRefresh={loadSharedVersions}
            onApplied={loadAll}
          />
        </div>
      </div>
    </div>
  );
};

export default CvsStoresPage;
