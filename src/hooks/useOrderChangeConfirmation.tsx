import { useState } from 'react';
import ConfirmActionDialog from '@/components/ConfirmActionDialog';

interface PendingChange {
  value: string;
  apply: () => void;
}

export function useOrderChangeConfirmation(target: string, otherPageCount = 0) {
  const [pending, setPending] = useState<PendingChange | null>(null);
  const locksItems = (value: string) => value === '已出貨' || value === '取消訂單';

  const requestChange = (value: string, apply: () => void) => {
    if (locksItems(value) || otherPageCount > 0) {
      setPending({ value, apply });
    } else {
      apply();
    }
  };

  const confirmation = pending && (
    <ConfirmActionDialog
      open
      title={`將${target}改為「${pending.value}」？`}
      description={[
        otherPageCount > 0 && `選取範圍含其他頁 ${otherPageCount} 筆，會一併更新。`,
        locksItems(pending.value) && '商品將永久鎖定，即使改回原狀態也無法再修改品項或數量。',
      ].filter(Boolean).join('')}
      destructive={locksItems(pending.value)}
      confirmLabel="確認更新"
      onCancel={() => setPending(null)}
      onConfirm={() => {
        setPending(null);
        pending.apply();
      }}
    />
  );

  return { requestChange, confirmation };
}
