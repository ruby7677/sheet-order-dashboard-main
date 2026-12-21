import React from 'react';
import { Button } from '@/components/ui/button';
import type { SmartPasteController } from '@/hooks/useSmartPaste';

interface ReturningCustomerBannerProps {
  controller: SmartPasteController;
  disabled: boolean;
}

/** 電話比對舊客的結果；查不到不顯示，查詢失敗只提示，不擋手抄流程。 */
export const ReturningCustomerBanner: React.FC<ReturningCustomerBannerProps> = ({ controller: sp, disabled }) => {
  const state = sp.returning;
  if (state.status === 'idle' || state.status === 'none') return null;
  if (state.status === 'loading') return <p role="status" className="mt-4 text-sm text-muted-foreground">正在比對舊客…</p>;
  if (state.status === 'error') {
    return (
      <div role="status" className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        <span>舊客查詢失敗，可直接繼續填寫。</span>
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={sp.retryReturning}>重試</Button>
      </div>
    );
  }
  if (state.status === 'multiple') {
    return (
      <div role="status" className="mt-4 text-sm">
        <p className="font-medium">這支電話對到多位舊客，請選擇：</p>
        <div className="mt-1 flex flex-wrap gap-2">
          {state.matches.map((customer) => (
            <Button key={customer.id} type="button" size="sm" variant="outline" disabled={disabled} onClick={() => sp.chooseReturning(customer)}>
              {customer.name}（購買 {customer.purchaseCount} 次）
            </Button>
          ))}
        </div>
      </div>
    );
  }
  const { customer, conflicts } = state;
  return (
    <div role="status" className="mt-4 rounded-md border bg-muted/30 p-3 text-sm">
      <p>
        <span className="font-medium">舊客：</span>
        {customer.name}／購買 {customer.purchaseCount} 次／上次：{customer.deliveryMethod || '未記錄'} {customer.address}
      </p>
      {conflicts.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-amber-800 dark:text-amber-200">
          {conflicts.map((c) => <li key={c}>{c}</li>)}
        </ul>
      )}
      <Button type="button" size="sm" className="mt-2 min-h-10" disabled={disabled} onClick={sp.applyReturning}>
        帶入舊客資料
      </Button>
    </div>
  );
};
