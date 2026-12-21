import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface ReconcileReasonDialogProps {
  open: boolean;
  actionLabel: string;
  orderId: string;
  busy?: boolean;
  onCancel: () => void;
  onSubmit: (reason: string) => void;
}

const MIN_REASON_LENGTH = 3;

export const ReconcileReasonDialog: React.FC<ReconcileReasonDialogProps> = ({
  open,
  actionLabel,
  orderId,
  busy = false,
  onCancel,
  onSubmit,
}) => {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setReason('');
      setError('');
    }
  }, [open]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < MIN_REASON_LENGTH) {
      setError(`請至少輸入 ${MIN_REASON_LENGTH} 個字說明核對依據與原因`);
      return;
    }
    setError('');
    onSubmit(trimmed);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader className="text-left">
          <DialogTitle>填寫核對依據：{actionLabel}</DialogTitle>
          <DialogDescription>
            訂單識別：<span className="font-mono break-all">{orderId}</span>。核對原因將永久留存於稽核紀錄。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="reconcile-reason-input">核對依據與原因（至少 3 個字）</Label>
            <Textarea
              id="reconcile-reason-input"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (error && e.target.value.trim().length >= MIN_REASON_LENGTH) {
                  setError('');
                }
              }}
              placeholder="例如：已核對 Google Sheet 該筆訂單欄位皆已更新"
              rows={3}
              className="text-base sm:text-sm"
              disabled={busy}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'reconcile-reason-error' : undefined}
            />
            {error && (
              <p id="reconcile-reason-error" role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>

          <DialogFooter className="flex-row gap-2 sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="h-11 flex-1 sm:h-10 sm:flex-none"
              onClick={onCancel}
              disabled={busy}
            >
              取消
            </Button>
            <Button
              type="submit"
              className="h-11 flex-1 sm:h-10 sm:flex-none"
              disabled={busy}
            >
              {busy ? '送出中...' : '確認送出'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
