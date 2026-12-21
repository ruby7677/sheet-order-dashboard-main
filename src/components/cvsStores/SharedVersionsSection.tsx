import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Database,
  Eye,
  Play,
  RefreshCw,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import {
  applyStoreSync,
  fetchStoreSyncPreview,
  formatSampleValue,
  formatSharedSourceLabel,
  formatStoreDateTime,
  type SharedStoreVersion,
  type StoreSyncApplyResult,
  type StoreSyncPreview,
} from '@/services/cvsStoresService';

interface SharedVersionsSectionProps {
  versions: SharedStoreVersion[];
  loading: boolean;
  loadError: string | null;
  onRefresh: () => void | Promise<void>;
  onApplied: () => void | Promise<void>;
}

const renderSampleList = (title: string, samples: unknown[]) => {
  if (!Array.isArray(samples) || samples.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <h4 className="text-xs font-semibold text-muted-foreground">
        {title}（顯示 {samples.length} 筆樣本）
      </h4>
      <ul className="space-y-1 rounded-md border bg-muted/30 p-2.5 text-xs leading-relaxed">
        {samples.map((sample, index) => (
          <li key={index} className="break-words">
            {formatSampleValue(sample) || '（無詳細欄位）'}
          </li>
        ))}
      </ul>
    </div>
  );
};

export const SharedVersionsSection: React.FC<SharedVersionsSectionProps> = ({
  versions,
  loading,
  loadError,
  onRefresh,
  onApplied,
}) => {
  const { toast } = useToast();

  const [previewingVersion, setPreviewingVersion] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [preview, setPreview] = useState<StoreSyncPreview | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applyResult, setApplyResult] = useState<StoreSyncApplyResult | null>(null);
  const applyLockRef = useRef(false);

  const versionKey = versions.map((item) => item.version).join('|');
  useEffect(() => {
    setPreview(null);
    setPreviewError(null);
    setConfirmOpen(false);
  }, [versionKey]);

  const isBusy = loading || previewingVersion !== null || isApplying;

  const handlePreview = async (version: string) => {
    if (isBusy) return;
    setPreviewingVersion(version);
    setPreviewError(null);
    setApplyError(null);
    setApplyResult(null);
    try {
      const data = await fetchStoreSyncPreview(version);
      setPreview(data);
    } catch (error) {
      const message = error instanceof Error ? error.message : '預覽差異失敗';
      setPreview(null);
      setPreviewError(message);
      toast({
        title: '預覽差異失敗',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setPreviewingVersion(null);
    }
  };

  const handleConfirmApply = async () => {
    if (applyLockRef.current || !preview || !preview.ok) return;
    applyLockRef.current = true;
    setConfirmOpen(false);
    setIsApplying(true);
    setApplyError(null);
    setApplyResult(null);

    try {
      const result = await applyStoreSync(preview.version, preview.source_sha256);
      setApplyResult(result);

      if (!result.ok) {
        toast({
          title: '無法套用門市資料',
          description: result.message || '同步檢查未通過',
          variant: 'destructive',
        });
        return;
      }

      setPreview(null);
      if (result.code === 'APPLIED_STATE_UNSAVED') {
        toast({
          title: '門市已更新，但同步狀態未寫入',
          description: result.warning || '請留意同步紀錄可能未保存。',
          variant: 'destructive',
        });
      } else {
        toast({
          title: '門市資料已套用',
          description: `已套用版本 ${preview.version} 到本站。`,
        });
      }
      await onApplied();
    } catch (error) {
      const message = error instanceof Error ? error.message : '套用門市資料失敗';
      setApplyError(message);
      toast({
        title: '套用失敗',
        description: message,
        variant: 'destructive',
      });
    } finally {
      applyLockRef.current = false;
      setIsApplying(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Database className="h-5 w-5" />
          共享版本清單（最多保留最新兩版）
        </CardTitle>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void onRefresh()}
          disabled={isBusy}
          aria-label="重新整理共享版本清單"
          className="w-full sm:w-auto"
        >
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          重新整理
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {loadError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>無法讀取共享版本</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        )}

        {applyError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>套用失敗</AlertTitle>
            <AlertDescription>{applyError}</AlertDescription>
          </Alert>
        )}

        {applyResult && !applyResult.ok && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>套用遭阻擋（{applyResult.code}）</AlertTitle>
            <AlertDescription className="space-y-1.5">
              {applyResult.message && <p>{applyResult.message}</p>}
              {Array.isArray(applyResult.blockers) && applyResult.blockers.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-xs sm:text-sm">
                  {applyResult.blockers.map((blocker, idx) => (
                    <li key={idx}>{blocker}</li>
                  ))}
                </ul>
              )}
            </AlertDescription>
          </Alert>
        )}

        {applyResult && applyResult.ok && applyResult.code === 'APPLIED_STATE_UNSAVED' && (
          <Alert
            role="status"
            className="border-amber-400 bg-amber-50 text-amber-950 [&>svg]:text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-100 dark:[&>svg]:text-amber-400"
          >
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>已套用門市資料，但狀態紀錄未完全寫入</AlertTitle>
            <AlertDescription className="space-y-1">
              {applyResult.warning && <p>{applyResult.warning}</p>}
              {applyResult.message && <p>{applyResult.message}</p>}
              <p className="text-xs">
                備份代號：<span className="font-mono font-medium">{applyResult.backup_id || '無'}</span>
              </p>
            </AlertDescription>
          </Alert>
        )}

        {applyResult && applyResult.ok && applyResult.code === 'APPLIED' && (
          <Alert role="status" className="border-green-300 bg-green-50 text-green-950 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-100">
            <CheckCircle2 className="h-4 w-4 text-green-700 dark:text-emerald-400" />
            <AlertTitle>套用成功</AlertTitle>
            <AlertDescription>
              {applyResult.message || '已將共享門市資料套用至本站，並更新同步狀態。'}
              {applyResult.backup_id ? `（備份代號：${applyResult.backup_id}）` : ''}
            </AlertDescription>
          </Alert>
        )}

        {versions.length === 0 ? (
          <div
            role="status"
            className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground"
          >
            {loading ? '正在讀取共享版本…' : '目前共享區尚無門市版本；潮吉站每週日會自動寫入，也可於上方手動上傳 CSV 補救。'}
          </div>
        ) : (
          <div className="space-y-3">
            {versions.map((item) => {
              const isCurrentPreview = preview?.version === item.version;
              const isPreviewingThis = previewingVersion === item.version;
              return (
                <div
                  key={item.version}
                  className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={item.source === 'lopokao' ? 'default' : 'secondary'}>
                        {formatSharedSourceLabel(item.source)}
                      </Badge>
                      <span className="font-mono text-sm font-semibold break-all">
                        {item.version}
                      </span>
                      {isCurrentPreview && (
                        <Badge variant="outline">已預覽</Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground sm:text-sm">
                      <span>抓取時間：{formatStoreDateTime(item.fetched_at)}</span>
                      <span className="tabular-nums">
                        筆數：{item.count.toLocaleString()} 筆
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void handlePreview(item.version)}
                      disabled={isBusy}
                      aria-label={`預覽版本 ${item.version} 的門市差異`}
                      className="w-full sm:w-auto"
                    >
                      <Eye className="mr-2 h-4 w-4" />
                      {isPreviewingThis ? '預覽中…' : '預覽差異'}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {previewError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>無法預覽差異</AlertTitle>
            <AlertDescription>{previewError}</AlertDescription>
          </Alert>
        )}

        {preview && !preview.ok && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>預覽檢查未通過（{preview.code || 'BLOCKED'}）</AlertTitle>
            <AlertDescription className="space-y-2">
              {preview.message && <p>{preview.message}</p>}
              {Array.isArray(preview.blockers) && preview.blockers.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-xs sm:text-sm">
                  {preview.blockers.map((blocker, idx) => (
                    <li key={idx}>{blocker}</li>
                  ))}
                </ul>
              )}
            </AlertDescription>
          </Alert>
        )}

        {preview && preview.ok && (
          <div
            role="status"
            aria-live="polite"
            className="space-y-4 rounded-lg border bg-muted/20 p-4"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <h3 className="text-base font-semibold">
                  差異預覽：<span className="font-mono">{preview.version}</span>
                </h3>
                <p className="text-xs text-muted-foreground">
                  套用前 {preview.before_total.toLocaleString()} 筆 → 套用後{' '}
                  {preview.after_total.toLocaleString()} 筆
                  {preview.rewrote_store_suffix ? '（已自動正規化店名「門市」後綴）' : ''}
                </p>
              </div>
              <Button
                type="button"
                onClick={() => setConfirmOpen(true)}
                disabled={isBusy}
                aria-label={`套用版本 ${preview.version} 到本站`}
                className="w-full sm:w-auto"
              >
                <Play className="mr-2 h-4 w-4" />
                {isApplying ? '套用中…' : '套用到本站'}
              </Button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center text-xs sm:text-sm">
              <div className="rounded-md border bg-background p-2.5">
                <div className="text-muted-foreground">新增門市</div>
                <div className="mt-0.5 text-base font-bold text-green-700 dark:text-emerald-400 tabular-nums">
                  +{preview.added_count.toLocaleString()}
                </div>
              </div>
              <div className="rounded-md border bg-background p-2.5">
                <div className="text-muted-foreground">移除門市</div>
                <div className="mt-0.5 text-base font-bold text-destructive tabular-nums">
                  -{preview.removed_count.toLocaleString()}
                </div>
              </div>
              <div className="rounded-md border bg-background p-2.5">
                <div className="text-muted-foreground">資料變更</div>
                <div className="mt-0.5 text-base font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                  {preview.changed_count.toLocaleString()}
                </div>
              </div>
            </div>

            {Array.isArray(preview.per_city) && preview.per_city.length > 0 && (
              <div className="max-h-64 overflow-y-auto rounded-md border bg-background">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>縣市</TableHead>
                      <TableHead className="text-right">套用前</TableHead>
                      <TableHead className="text-right">套用後</TableHead>
                      <TableHead className="text-right">增減</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.per_city.map((row) => {
                      const diff = row.after - row.before;
                      return (
                        <TableRow key={row.city}>
                          <TableCell className="font-medium">{row.city}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.before.toLocaleString()}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.after.toLocaleString()}
                          </TableCell>
                          <TableCell
                            className={`text-right tabular-nums ${
                              diff > 0 ? 'text-green-700 dark:text-emerald-400' : diff < 0 ? 'text-destructive' : 'text-muted-foreground'
                            }`}
                          >
                            {diff > 0 ? `+${diff}` : diff}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}

            <div className="space-y-3">
              {renderSampleList('新增門市樣本', preview.added_samples)}
              {renderSampleList('移除門市樣本', preview.removed_samples)}
              {renderSampleList('變更門市樣本', preview.changed_samples)}
            </div>
          </div>
        )}
      </CardContent>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>確認套用 7-11 門市資料？</AlertDialogTitle>
            <AlertDialogDescription>
              即將把共享版本 <span className="font-mono font-semibold">{preview?.version}</span>{' '}
              套用至本站前台結帳門市清單（{preview?.before_total.toLocaleString()} 筆 →{' '}
              {preview?.after_total.toLocaleString()} 筆，新增 {preview?.added_count.toLocaleString()}、移除{' '}
              {preview?.removed_count.toLocaleString()}、變更 {preview?.changed_count.toLocaleString()}）。
              此操作會立即影響前台顧客選擇門市，確定要繼續嗎？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isApplying}>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleConfirmApply()}
              disabled={isApplying}
            >
              確認套用到本站
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};
