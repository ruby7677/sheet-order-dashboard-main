import { useCallback, useState } from 'react';
import ConfirmActionDialog from '@/components/ConfirmActionDialog';

interface PendingChange {
  target: string;
  value: string;
  apply: () => void;
  onCancel?: () => void;
}

const locksItems = (value: string) => value === '已出貨' || value === '取消訂單';

export function useOrderChangeConfirmation(target: string, otherPageCount = 0) {
  const [pending, setPending] = useState<PendingChange | null>(null);

  const requestChange = useCallback(
    (value: string, apply: () => void, overrideTarget?: string, onCancel?: () => void) => {
      if (locksItems(value) || otherPageCount > 0) {
        setPending({ target: overrideTarget ?? target, value, apply, onCancel });
      } else {
        apply();
      }
    },
    [otherPageCount, target]
  );

  const confirmation = pending && (
    <ConfirmActionDialog
      open
      title={`將${pending.target}改為「${pending.value}」？`}
      description={[
        otherPageCount > 0 && `選取範圍含其他頁 ${otherPageCount} 筆，會一併更新。`,
        pending.value === '取消訂單' && '取消後無法恢復；商品將永久鎖定，無法再修改品項或數量。',
        pending.value === '已出貨' && '商品將永久鎖定，即使改回原狀態也無法再修改品項或數量。',
      ].filter(Boolean).join('')}
      destructive={locksItems(pending.value)}
      confirmLabel="確認更新"
      onCancel={() => {
        const cancelCb = pending.onCancel;
        setPending(null);
        cancelCb?.();
      }}
      onConfirm={() => {
        const applyCb = pending.apply;
        setPending(null);
        applyCb();
      }}
    />
  );

  return { requestChange, confirmation };
}
