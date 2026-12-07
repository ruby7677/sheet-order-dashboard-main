import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  Globe,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import {
  buildFetchedCsv,
  downloadCsv,
  FetchAbortedError,
  fetchOfficialStores,
  keepScreenOn,
  saveSharedStoreCsv,
  validateAndPrepareStoreCsv,
  type StoreFetchFailure,
  type StoreFetchProgress,
} from '@/services/cvsStoresService';
import { StoreCsvResultPanel, type ValidationState } from './StoreCsvResultPanel';

interface StoreFetchUploadSectionProps {
  disabled?: boolean;
  onSaved: () => void | Promise<void>;
}

export const StoreFetchUploadSection: React.FC<StoreFetchUploadSectionProps> = ({
  disabled = false,
  onSaved,
}) => {
  const { toast } = useToast();
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [isFetching, setIsFetching] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [progress, setProgress] = useState<StoreFetchProgress | null>(null);
  const [byCity, setByCity] = useState<Map<string, string[][]>>(() => new Map());
  const [failed, setFailed] = useState<StoreFetchFailure[]>([]);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccessMessage, setSaveSuccessMessage] = useState<string | null>(null);
  const [validation, setValidation] = useState<ValidationState | null>(null);

  const mountedRef = useRef(true);
  const fetchLockRef = useRef(false);
  const saveLockRef = useRef(false);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const wakeLockReleaseRef = useRef<(() => void) | null>(null);

  const isBusy = disabled || isFetching || isSaving;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      fetchAbortRef.current?.abort();
      fetchAbortRef.current = null;
      wakeLockReleaseRef.current?.();
      wakeLockReleaseRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!isFetching) return undefined;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isFetching]);

  const failedCities = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of failed) {
      if (item.city && !seen.has(item.city)) {
        seen.add(item.city);
        list.push(item.city);
      }
    }
    return list;
  }, [failed]);

  const progressPercent = useMemo(() => {
    if (!progress || progress.cityTotal <= 0) return 0;
    const townFraction =
      progress.townsTotal > 0 ? Math.min(1, progress.townsDone / progress.townsTotal) : 0;
    return Math.min(100, Math.round(((progress.cityIndex + townFraction) / progress.cityTotal) * 100));
  }, [progress]);

  const applyFetchedResult = (mergedMap: Map<string, string[][]>, nextFailed: StoreFetchFailure[]) => {
    setByCity(mergedMap);
    setFailed(nextFailed);
    if (mergedMap.size === 0) {
      setValidation(null);
      return;
    }
    const { csv } = buildFetchedCsv(mergedMap);
    const { plan, prepared } = validateAndPrepareStoreCsv(csv);
    setValidation({
      rawCsv: csv,
      sourceLabel: '7-11 官方網站抓取',
      fetchedAtIso: new Date().toISOString(),
      plan,
      prepared,
    });
  };

  const runFetch = async (citiesToFetch?: string[]) => {
    if (disabled || fetchLockRef.current || saveLockRef.current) return;
    fetchLockRef.current = true;
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    setIsFetching(true);
    setFetchError(null);
    setSaveError(null);
    setSaveSuccessMessage(null);
    setProgress(null);
    if (!citiesToFetch) {
      setByCity(new Map());
      setFailed([]);
      setValidation(null);
    }

    try {
      const releaseWakeLock = await keepScreenOn();
      if (!mountedRef.current || controller.signal.aborted) {
        releaseWakeLock();
        return;
      }
      wakeLockReleaseRef.current = releaseWakeLock;

      const baseMap = citiesToFetch ? new Map(byCity) : new Map<string, string[][]>();
      const result = await fetchOfficialStores({
        ...(citiesToFetch ? { cities: citiesToFetch } : {}),
        signal: controller.signal,
        onProgress: (nextProgress) => {
          if (!mountedRef.current || controller.signal.aborted) return;
          setProgress(nextProgress);
        },
      });
      if (!mountedRef.current || controller.signal.aborted) return;

      for (const [city, rows] of result.byCity.entries()) {
        baseMap.set(city, rows);
      }
      applyFetchedResult(baseMap, result.failed);
      if (result.failed.length > 0) {
        toast({
          title: '部分縣市抓取失敗',
          description: `共有 ${result.failed.length} 筆查詢失敗，請重試失敗縣市後再存到共享區。`,
          variant: 'destructive',
        });
      } else {
        toast({
          title: '抓取完成',
          description: '已完成全部縣市門市抓取與格式檢查。',
        });
      }
    } catch (error) {
      if (error instanceof FetchAbortedError || !mountedRef.current || controller.signal.aborted) {
        return;
      }
      const message = error instanceof Error ? error.message : '抓取 7-11 門市失敗';
      setFetchError(message);
      toast({
        title: '抓取失敗',
        description: message,
        variant: 'destructive',
      });
    } finally {
      wakeLockReleaseRef.current?.();
      wakeLockReleaseRef.current = null;
      if (fetchAbortRef.current === controller) {
        fetchAbortRef.current = null;
      }
      fetchLockRef.current = false;
      if (mountedRef.current) {
        setIsFetching(false);
      }
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || isBusy) return;

    setValidation(null);
    setFetchError(null);
    setSaveError(null);
    setSaveSuccessMessage(null);
    setFailed([]);
    setByCity(new Map());
    setProgress(null);

    try {
      const text = await file.text();
      if (!mountedRef.current) return;
      const { plan, prepared } = validateAndPrepareStoreCsv(text);
      setValidation({
        rawCsv: text,
        sourceLabel: `手動選擇檔案：${file.name}`,
        fetchedAtIso: new Date().toISOString(),
        plan,
        prepared,
      });
    } catch (error) {
      if (!mountedRef.current) return;
      const message = error instanceof Error ? error.message : '讀取 CSV 檔案失敗';
      setFetchError(message);
      toast({
        title: '讀取檔案失敗',
        description: message,
        variant: 'destructive',
      });
    }
  };

  const handleDownloadCsv = () => {
    if (!validation) return;
    const csvToDownload = validation.prepared.ok ? validation.prepared.csv : validation.rawCsv;
    if (!csvToDownload) return;
    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadCsv(csvToDownload, `711-stores-${dateStamp}.csv`);
  };

  const handleSaveToShared = async () => {
    if (
      disabled ||
      saveLockRef.current ||
      fetchLockRef.current ||
      !validation ||
      !validation.prepared.ok ||
      failed.length > 0
    ) {
      return;
    }
    saveLockRef.current = true;
    setIsSaving(true);
    setSaveError(null);
    setSaveSuccessMessage(null);
    try {
      const saved = await saveSharedStoreCsv(validation.prepared.csv, validation.fetchedAtIso);
      if (!mountedRef.current) return;
      const message = `已存到共享區（版本 ${saved.version}，共 ${saved.count.toLocaleString()} 筆）。`;
      setSaveSuccessMessage(message);
      toast({
        title: '已存到共享區',
        description: message,
      });
      await onSaved();
    } catch (error) {
      if (!mountedRef.current) return;
      const message = error instanceof Error ? error.message : '儲存到共享區失敗';
      setSaveError(message);
      toast({
        title: '儲存失敗',
        description: message,
        variant: 'destructive',
      });
    } finally {
      saveLockRef.current = false;
      if (mountedRef.current) {
        setIsSaving(false);
      }
    }
  };

  const canSaveToShared =
    !isBusy && Boolean(validation?.prepared.ok) && failed.length === 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Globe className="h-5 w-5" />
          取得最新門市資料（抓取或手動上傳 CSV）
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <Button
            type="button"
            onClick={() => void runFetch()}
            disabled={isBusy}
            aria-label="從 7-11 官方網站抓取門市資料"
            className="w-full sm:w-auto"
          >
            <RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
            {isFetching ? '正在抓取官方門市…' : '從 7-11 官方網站抓取'}
          </Button>

          {failedCities.length > 0 && (
            <Button
              type="button"
              variant="outline"
              onClick={() => void runFetch(failedCities)}
              disabled={isBusy}
              aria-label={`只重抓失敗縣市，共 ${failedCities.length} 個縣市`}
              className="w-full border-amber-400 text-amber-900 hover:bg-amber-50 sm:w-auto"
            >
              <RotateCcw className="mr-2 h-4 w-4" />
              只重抓失敗縣市（{failedCities.length}）
            </Button>
          )}

          <input
            ref={fileInputRef}
            id={fileInputId}
            type="file"
            accept=".csv,text/csv"
            onChange={(event) => void handleFileChange(event)}
            disabled={isBusy}
            className="sr-only"
            aria-label="選擇門市 CSV 檔案"
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
            disabled={isBusy}
            aria-label="手動選擇 CSV 檔案"
            className="w-full sm:w-auto"
          >
            <FileSpreadsheet className="mr-2 h-4 w-4" />
            手動選 CSV 檔
          </Button>
        </div>

        {isFetching && (
          <div
            role="status"
            aria-live="polite"
            className="space-y-2 rounded-lg border bg-muted/40 p-3 text-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                {progress
                  ? `抓取中：${progress.city}（縣市 ${progress.cityIndex + 1} / ${progress.cityTotal}${
                      progress.townsTotal > 0
                        ? `，鄉鎮 ${Math.min(progress.townsDone, progress.townsTotal)} / ${progress.townsTotal}`
                        : ''
                    }）`
                  : '正在準備連線並保持螢幕常亮…'}
              </span>
              <span className="tabular-nums text-muted-foreground">{progressPercent}%</span>
            </div>
            <div
              role="progressbar"
              aria-label="門市抓取進度"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPercent}
              className="h-2 w-full overflow-hidden rounded-full bg-secondary"
            >
              <div
                className="h-full bg-primary transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              抓取期間請勿關閉或離開此頁面；系統已嘗試啟用螢幕常亮。
            </p>
          </div>
        )}

        {fetchError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>操作錯誤</AlertTitle>
            <AlertDescription>{fetchError}</AlertDescription>
          </Alert>
        )}

        {failed.length > 0 && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>抓取未完成，尚不可存到共享區</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>
                以下縣市／鄉鎮查詢失敗，請點選「只重抓失敗縣市」補齊後再存到共享區：
              </p>
              <ul className="list-disc space-y-1 pl-5 text-xs sm:text-sm">
                {failed.slice(0, 20).map((item, idx) => (
                  <li key={`${item.city}-${item.town}-${idx}`}>
                    {item.city}
                    {item.town ? ` ${item.town}` : ''}：{item.reason}
                  </li>
                ))}
                {failed.length > 20 && (
                  <li>…其餘還有 {failed.length - 20} 筆失敗項目</li>
                )}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {validation && (
          <StoreCsvResultPanel
            validation={validation}
            hasFailures={failed.length > 0}
            isBusy={isBusy}
            isSaving={isSaving}
            canSave={canSaveToShared}
            onDownload={handleDownloadCsv}
            onSave={() => void handleSaveToShared()}
          />
        )}

        {saveError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>儲存到共享區失敗</AlertTitle>
            <AlertDescription>{saveError}</AlertDescription>
          </Alert>
        )}

        {saveSuccessMessage && (
          <Alert role="status" className="border-green-300 bg-green-50 text-green-950">
            <CheckCircle2 className="h-4 w-4 text-green-700" />
            <AlertTitle>儲存成功</AlertTitle>
            <AlertDescription>{saveSuccessMessage}</AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  );
};
