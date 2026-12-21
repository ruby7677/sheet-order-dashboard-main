import React from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AlertCircle, CheckCircle2, Download, Upload } from 'lucide-react';
import type { PlanStoreUploadResult, PrepareSharedCsvResult } from '@/services/cvsStoresService';

export interface ValidationState {
  rawCsv: string;
  sourceLabel: string;
  fetchedAtIso: string;
  plan: PlanStoreUploadResult | null;
  prepared: PrepareSharedCsvResult;
}

interface StoreCsvResultPanelProps {
  validation: ValidationState;
  isBusy: boolean;
  isSaving: boolean;
  canSave: boolean;
  onDownload: () => void;
  onSave: () => void;
}

export const StoreCsvResultPanel: React.FC<StoreCsvResultPanelProps> = ({
  validation,
  isBusy,
  isSaving,
  canSave,
  onDownload,
  onSave,
}) => (
  <div
    role="status"
    aria-live="polite"
    className="space-y-3 rounded-lg border p-4"
  >
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="space-y-0.5">
        <p className="text-sm font-medium">{validation.sourceLabel}</p>
        <p className="text-xs text-muted-foreground">
          解析總筆數：
          <span className="font-semibold text-foreground tabular-nums">
            {(validation.plan?.total ?? validation.prepared.rows).toLocaleString()}
          </span>{' '}
          筆
          {validation.prepared.ok &&
            `（共享區標準化後 ${validation.prepared.rows.toLocaleString()} 筆）`}
        </p>
      </div>
      {validation.prepared.ok ? (
        <Badge className="bg-green-700 text-white hover:bg-green-700 dark:bg-green-200 dark:text-green-950 dark:hover:bg-green-200">
          <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
          格式檢查通過
        </Badge>
      ) : (
        <Badge variant="destructive">
          <AlertCircle className="mr-1 h-3.5 w-3.5" />
          有阻擋原因
        </Badge>
      )}
    </div>

    {validation.prepared.blockers.length > 0 && (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>格式檢查未通過</AlertTitle>
        <AlertDescription>
          <ul className="list-disc space-y-1 pl-5 text-xs sm:text-sm">
            {validation.prepared.blockers.map((blocker, idx) => (
              <li key={idx}>{blocker}</li>
            ))}
          </ul>
        </AlertDescription>
      </Alert>
    )}

    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      <Button
        type="button"
        variant="outline"
        onClick={onDownload}
        disabled={isBusy || !validation.rawCsv}
        aria-label="下載 CSV 檔案"
        className="w-full sm:w-auto"
      >
        <Download className="mr-2 h-4 w-4" />
        下載 CSV
      </Button>
      <Button
        type="button"
        onClick={onSave}
        disabled={!canSave}
        aria-label="將檢查通過的門市 CSV 存到共享區"
        className="w-full sm:w-auto"
      >
        <Upload className="mr-2 h-4 w-4" />
        {isSaving ? '正在存到共享區…' : '存到共享區'}
      </Button>
    </div>
  </div>
);
