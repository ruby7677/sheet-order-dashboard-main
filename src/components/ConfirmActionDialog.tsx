import React from 'react';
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

interface ConfirmActionDialogProps {
  open: boolean;
  title: string;
  description: string;
  details?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * 全站共用二次確認 AlertDialog（取代原生 window.confirm，適配深淺主題並鎖定進行中狀態）
 */
export const ConfirmActionDialog: React.FC<ConfirmActionDialogProps> = ({
  open,
  title,
  description,
  details,
  confirmLabel = '確認',
  cancelLabel = '取消',
  destructive = true,
  busy = false,
  onCancel,
  onConfirm,
}) => (
  <AlertDialog
    open={open}
    onOpenChange={(next) => {
      if (!next && !busy) onCancel();
    }}
  >
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{description}</AlertDialogDescription>
      </AlertDialogHeader>

      {details && (
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm text-foreground">
          {details}
        </div>
      )}

      <AlertDialogFooter>
        <AlertDialogCancel className="h-11 sm:h-10" disabled={busy}>
          {cancelLabel}
        </AlertDialogCancel>
        <AlertDialogAction
          className={
            destructive
              ? 'h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90 sm:h-10'
              : 'h-11 sm:h-10'
          }
          disabled={busy}
          onClick={(e) => {
            e.preventDefault();
            onConfirm();
          }}
        >
          {busy ? '處理中...' : confirmLabel}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

export default ConfirmActionDialog;
