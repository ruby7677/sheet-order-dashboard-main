import React from 'react';
import { Button } from '@/components/ui/button';
import type { DuplicateCheckState } from '@/hooks/useDuplicateOrderCheck';
import type { SimilarOrder } from '@/lib/manualOrderDuplicates';

const MATCH_TEXT: Record<SimilarOrder['match'], string> = {
  same: '品項與數量相同',
  different: '品項或數量不同',
  unknown: '舊單品項無法確認',
};
const time = (at: number) => new Date(at).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** 核對畫面上的重複建單提醒；只提醒，不阻擋送出。 */
export const DuplicateOrderNotice: React.FC<{ state: DuplicateCheckState; onRecheck: () => void; disabled?: boolean }> = ({
  state,
  onRecheck,
  disabled,
}) => {
  if (state.status === 'idle') return null;
  const recheck = (
    <Button type="button" size="sm" variant="outline" className="min-h-10" disabled={disabled || state.status === 'checking'} onClick={onRecheck}>
      重新檢查
    </Button>
  );
  if (state.status === 'checking') {
    return <p role="status" className="text-sm text-muted-foreground">正在檢查是否已有同一位客人的訂單…尚未完成檢查，仍可送出。</p>;
  }
  if (state.status === 'unchecked') {
    return (
      <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
        {state.reason === 'phone' ? '此電話不是手機號碼，無法比對是否重複建單。' : '日期無法辨識，無法比對是否重複建單。'}
      </p>
    );
  }
  const checkedAt = <span className="text-muted-foreground">（檢查時間 {time(state.checkedAt)}）</span>;
  if (state.status === 'clear') {
    return (
      <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>未發現同電話、同日期的訂單{checkedAt}</span>
        {recheck}
      </div>
    );
  }
  if (state.status === 'unknown') {
    return (
      <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-amber-700 dark:text-amber-300">
        <span>無法確認是否重複建單（訂單讀取失敗或逾時），仍可送出。{checkedAt}</span>
        {recheck}
      </div>
    );
  }
  const same = state.matches.some((m) => m.match === 'same');
  return (
    <div
      role="status"
      className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-100"
    >
      <p className="font-medium">
        {same ? '可能重複建單：已有同電話、同日期、品項與數量相同的訂單' : '提醒：已有同電話、同日期的訂單'}
        {checkedAt}
      </p>
      <ul className="mt-1 list-disc pl-5">
        {state.matches.map((m) => (
          <li key={m.orderNumber}>
            {m.orderNumber}／{m.customerName}／{m.dueDate}（{MATCH_TEXT[m.match]}）
          </li>
        ))}
      </ul>
      <p className="mt-1">若客人確實要再訂一張可直接送出；若是另一位接單者已建過，請返回修改或放棄。</p>
      <div className="mt-2">{recheck}</div>
    </div>
  );
};
