import React from 'react';
import type { DuplicateCheckState } from '@/hooks/useDuplicateOrderCheck';

/** 核對畫面上的重複建單提醒；只提醒，不阻擋送出。 */
export const DuplicateOrderNotice: React.FC<{ state: DuplicateCheckState }> = ({ state }) => {
  if (state.status === 'idle' || state.status === 'clear') return null;
  if (state.status === 'checking') return <p role="status" className="text-sm text-muted-foreground">正在檢查是否已有同一位客人的訂單…</p>;
  if (state.status === 'unknown') {
    return <p role="status" className="text-sm text-amber-700 dark:text-amber-300">無法確認是否重複建單（訂單讀取失敗或逾時），仍可送出。</p>;
  }
  const strong = state.matches.some((m) => m.level === 'strong');
  return (
    <div
      role="status"
      className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-100"
    >
      <p className="font-medium">
        {strong ? '可能重複建單：已有同電話、同日期、同商品的訂單' : '提醒：已有同電話、同日期的訂單'}
      </p>
      <ul className="mt-1 list-disc pl-5">
        {state.matches.map((m) => (
          <li key={m.orderNumber}>
            {m.orderNumber}／{m.customerName}／{m.dueDate}
            {m.level === 'strong' ? '（商品相同）' : '（商品不同）'}
          </li>
        ))}
      </ul>
      <p className="mt-1">若客人確實要再訂一張可直接送出；若是另一位接單者已建過，請返回修改或放棄。</p>
    </div>
  );
};
