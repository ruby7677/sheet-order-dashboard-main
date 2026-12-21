import React from 'react';
import { Button } from '@/components/ui/button';
import type { ManualReceipt } from '@/services/manualOrderService';
import type { ManualOrderFields } from '@/components/ManualOrderFormSections';

export interface SelectedManualItem {
  id: string;
  name: string;
  unit: string;
  price: number;
  quantity: number;
  subtotal: number;
}

interface ManualOrderReceiptViewProps {
  receipt: ManualReceipt;
  sendSms: boolean;
  onAnother: () => void;
}

export const ManualOrderReceiptView: React.FC<ManualOrderReceiptViewProps> = ({
  receipt,
  sendSms,
  onAnother,
}) => (
  <section className="mx-auto max-w-3xl space-y-5 py-6">
    <h1 className="text-2xl font-semibold">手抄單已建立</h1>
    <div role="status" className="rounded-lg border bg-card p-5">
      <p>
        訂單識別：<span className="break-all font-mono text-sm">{receipt.order_id}</span>
      </p>
      <p className="mt-3">
        {receipt.sms_sent
          ? '簡訊已送出'
          : sendSms
            ? '簡訊尚未送出，請查看待辦對帳'
            : '依管理員選擇，未發送簡訊'}
      </p>
      {(receipt.customer_sync_pending || receipt.stock_confirmation_pending) && (
        <p className="mt-3 text-amber-800 dark:text-amber-300">
          訂單已儲存，部分同步尚待確認，請到待辦對帳查看。
        </p>
      )}
    </div>
    <Button className="min-h-11" onClick={onAnother}>
      建立下一張手抄單
    </Button>
  </section>
);

interface ManualOrderReviewSectionProps {
  fields: ManualOrderFields;
  selectedItems: SelectedManualItem[];
  totalUnits: number;
  subtotal: number;
  shipping: number;
  total: number;
  sendSms: boolean;
  pending: boolean;
  review: boolean;
  busy: boolean;
  submitDisabled: boolean;
  onConfirmSave: () => void;
  onBackToEdit: () => void;
}

export const ManualOrderReviewSection: React.FC<ManualOrderReviewSectionProps> = ({
  fields,
  selectedItems,
  totalUnits,
  subtotal,
  shipping,
  total,
  sendSms,
  pending,
  review,
  busy,
  submitDisabled,
  onConfirmSave,
  onBackToEdit,
}) => (
  <section className="rounded-lg border bg-card p-4 sm:p-6">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <dl className="grid grid-cols-2 gap-x-8 gap-y-2 text-sm tabular-nums">
        <dt>商品小計</dt>
        <dd className="text-right">NT$ {subtotal}</dd>
        <dt>運費</dt>
        <dd className="text-right">NT$ {shipping}</dd>
        <dt className="text-lg font-semibold">總金額</dt>
        <dd className="text-right text-lg font-semibold">NT$ {total}</dd>
      </dl>
      <div className="max-w-md space-y-2">
        <p className="text-sm leading-relaxed text-muted-foreground">
          {pending
            ? '結果尚待確認時，請核對原手抄單，避免重複建立。'
            : '先核對資料，再確認建立；按「核對訂單內容」尚不會送出訂單。'}
        </p>
        {!review && (
          <Button type="submit" className="min-h-11" disabled={submitDisabled}>
            {busy ? '處理中…' : pending ? '核對原手抄單' : '核對訂單內容'}
          </Button>
        )}
      </div>
    </div>

    {review && (
      <div className="mt-5 space-y-4 border-t pt-4">
        <h2 className="font-semibold">確認這張手抄單</h2>

        {/* 補齊訂購品項與數量明細，避免核對時漏看條數 */}
        {selectedItems.length > 0 && (
          <div className="rounded-lg border bg-muted/30 p-3">
            <div className="mb-2 text-xs font-semibold text-muted-foreground">
              訂購品項明細（共 {totalUnits} 份）
            </div>
            <ul className="divide-y divide-border text-sm">
              {selectedItems.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="font-medium text-foreground">
                    {item.name} × {item.quantity} {item.unit}
                  </span>
                  <span className="text-muted-foreground tabular-nums">NT$ {item.subtotal}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="text-sm">
          {fields.customerName} · {fields.phone} · {fields.deliveryMethod} · {fields.preferredDate}{' '}
          {fields.preferredTime}
        </p>
        <p className="text-sm">
          {fields.deliveryMethod === '7-11門市'
            ? `${fields.storeName} ${fields.storeId} ${fields.storeAddress}`
            : [fields.district, fields.area, fields.address].filter(Boolean).join(' ')}
        </p>
        <p className="text-sm">
          {fields.paymentMethod} · 款項{fields.paymentStatus} · {sendSms ? '發送簡訊' : '不發送簡訊'} · 成功後自動扣庫存
        </p>
        {fields.notes.trim() && (
          <p className="rounded bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950/50 dark:text-amber-100">
            備註：{fields.notes.trim()}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <Button type="button" className="min-h-11" disabled={busy} onClick={onConfirmSave}>
            {busy ? '建立中…' : '確認建立手抄單'}
          </Button>
          <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={onBackToEdit}>
            返回修改
          </Button>
        </div>
      </div>
    )}
  </section>
);
