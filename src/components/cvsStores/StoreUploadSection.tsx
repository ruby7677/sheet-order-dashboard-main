import React, { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AlertCircle, CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import {
  downloadCsv,
  saveSharedStoreCsv,
  validateAndPrepareStoreCsv,
} from '@/services/cvsStoresService';
import { StoreCsvResultPanel, type ValidationState } from './StoreCsvResultPanel';

interface StoreUploadSectionProps {
  disabled?: boolean;
  onSaved: () => void | Promise<void>;
}

export const StoreUploadSection: React.FC<StoreUploadSectionProps> = ({
  disabled = false,
  onSaved,
}) => {
  const { toast } = useToast();
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccessMessage, setSaveSuccessMessage] = useState<string | null>(null);
  const [validation, setValidation] = useState<ValidationState | null>(null);

  const mountedRef = useRef(true);
  const saveLockRef = useRef(false);

  const isBusy = disabled || isSaving;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || isBusy) return;

    setValidation(null);
    setUploadError(null);
    setSaveError(null);
    setSaveSuccessMessage(null);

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
      setUploadError(message);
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
      !validation ||
      !validation.prepared.ok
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

  const canSaveToShared = !isBusy && Boolean(validation?.prepared.ok);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Upload className="h-5 w-5" />
          手動上傳 CSV 到共享區（備援）
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          每週日由潮吉站自動抓取 7-11 門市並寫入共享區，本站每天自動套用；這裡只在需要手動補救時上傳。
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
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

        {uploadError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>操作錯誤</AlertTitle>
            <AlertDescription>{uploadError}</AlertDescription>
          </Alert>
        )}

        {validation && (
          <StoreCsvResultPanel
            validation={validation}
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
          <Alert role="status" className="border-green-300 bg-green-50 text-green-950 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-100">
            <CheckCircle2 className="h-4 w-4 text-green-700 dark:text-emerald-400" />
            <AlertTitle>儲存成功</AlertTitle>
            <AlertDescription>{saveSuccessMessage}</AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  );
};
