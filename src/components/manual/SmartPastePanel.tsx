import React from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import ConfirmActionDialog from '@/components/ConfirmActionDialog';
import { FIELD_LABELS } from '@/lib/smartPaste/apply';
import type { SmartPasteSource } from '@/lib/smartPaste';
import type { ManualOptions } from '@/services/manualOrderService';
import type { SmartPasteController } from '@/hooks/useSmartPaste';
import { ReturningCustomerBanner } from './ReturningCustomerBanner';

const PAYMENT_TEXT: Record<string, string> = { 'cash-on-delivery': '貨到付款', 'bank-unpaid': '銀行轉帳（未收費）' };

interface SmartPastePanelProps {
  controller: SmartPasteController;
  options: ManualOptions | null;
  /** 目前品項＋運費的試算總額，用於與客人提到的金額比對。 */
  total: number;
}

export const SmartPastePanel: React.FC<SmartPastePanelProps> = ({ controller: sp, options, total }) => {
  const result = sp.result;
  const disabled = Boolean(sp.disabledReason);
  const productName = (id?: string) => options?.products.find((p) => p.id === id)?.name ?? id ?? '';
  const describe = (field: string, value: string | number, productId?: string) =>
    field === 'quantities' ? `${productName(productId)} ${value}` : field === 'paymentChoice' ? PAYMENT_TEXT[String(value)] ?? value : value;

  return (
    <section aria-labelledby="smart-paste-title" className="rounded-lg border bg-card p-4 sm:p-6">
      <h2 id="smart-paste-title" className="text-lg font-semibold">智慧貼上</h2>
      <p id="smart-paste-help" className="mt-1 text-sm leading-relaxed text-muted-foreground">
        在對話欄複製多行訂單訊息，貼到這裡自動帶入。只填空白欄位；日期與已收費一律由你確認。
      </p>
      {sp.disabledReason && <p role="status" className="mt-3 text-sm text-amber-700 dark:text-amber-300">{sp.disabledReason}</p>}
      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
        <div className="space-y-2">
          <Label htmlFor="smart-paste-input">對話內容</Label>
          <Textarea
            id="smart-paste-input"
            aria-describedby="smart-paste-help"
            rows={5}
            maxLength={8000}
            value={sp.text}
            disabled={disabled}
            onChange={(event) => sp.setText(event.target.value)}
            onPaste={sp.onPaste}
            className="text-base"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="smart-paste-source">訊息來源</Label>
          <select
            id="smart-paste-source"
            className="h-11 w-full rounded-md border border-input bg-background px-3 text-base"
            value={sp.source}
            disabled={disabled}
            onChange={(event) => sp.setSource(event.target.value as SmartPasteSource)}
          >
            <option value="line">LINE</option>
            <option value="facebook">FB</option>
            <option value="other">其他</option>
          </select>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" className="min-h-11" disabled={disabled || !sp.text.trim()} onClick={sp.parse}>解析並填入</Button>
        <Button type="button" variant="outline" className="min-h-11" disabled={disabled || !sp.text.trim()} onClick={sp.overwrite}>以解析結果覆蓋</Button>
        <Button type="button" variant="ghost" className="min-h-11" disabled={disabled || (!sp.text && !result)} onClick={sp.clear}>清空</Button>
      </div>

      {result && (
        <div className="mt-4 space-y-4 text-sm">
          {result.recipientCard && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-800/70 dark:bg-amber-950/40">
              <p className="font-medium">收件資料（無法確認是客人說的，請核對原文）</p>
              <p className="mt-1">
                {[result.recipientCard.customerName, result.recipientCard.phone,
                  `${result.recipientCard.district ?? ''}${result.recipientCard.area ?? ''}${result.recipientCard.address ?? ''}`].filter(Boolean).join('／')}
              </p>
              <p className="mt-1 text-muted-foreground">原文：{result.recipientCard.source}</p>
              <Button id="smart-paste-card-apply" type="button" size="sm" className="mt-2 min-h-10" disabled={disabled} onClick={sp.adoptCard}>
                採用這組收件資料
              </Button>
            </div>
          )}
          {result.phoneCandidates && (
            <div>
              <p className="font-medium">找到多支電話，請選擇：</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {result.phoneCandidates.map((phone) => (
                  <Button key={phone} type="button" size="sm" variant="outline" disabled={disabled} onClick={() => sp.choosePhone(phone)}>{phone}</Button>
                ))}
              </div>
            </div>
          )}
          {sp.visibleCandidates.length > 0 && (
            <div>
              <p className="font-medium">候選（確認後按採用）</p>
              <ul className="mt-1 space-y-1">
                {sp.visibleCandidates.map((c, index) => (
                  <li key={`${c.field}-${c.productId ?? ''}-${c.value}`} className="flex flex-wrap items-center gap-2">
                    <span>{FIELD_LABELS[c.field]}：{describe(c.field, c.value, c.productId)}</span>
                    {c.source && <span className="text-muted-foreground">（{c.source}）</span>}
                    <Button
                      id={`smart-paste-candidate-${index}`}
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`採用${FIELD_LABELS[c.field]}：${describe(c.field, c.value, c.productId)}`}
                      disabled={disabled}
                      onClick={() => sp.adoptCandidate(c)}
                    >
                      採用
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {result.dateMentions.length > 0 && (
            <div>
              <p className="font-medium">客人提到的日期（請手選到貨日期）</p>
              <ul className="mt-1 list-disc pl-5">
                {result.dateMentions.map((d) => (
                  <li key={d.text}>{d.text}{d.parsed ? ` → ${d.parsed}${d.inPeriod === false ? '（不在檔期內）' : ''}` : ''}</li>
                ))}
              </ul>
            </div>
          )}
          {result.amountMentions.length > 0 && total > 0 && (
            <p className={result.amountMentions.some((a) => a.amount !== total) ? 'text-amber-700 dark:text-amber-300' : ''}>
              客人提到 {result.amountMentions.map((a) => `${a.amount} 元`).join('、')}／系統試算 {total} 元
            </p>
          )}
          {result.warnings.length + sp.notes.length > 0 && (
            <ul role="status" aria-label="智慧貼上提示" className="list-disc space-y-1 pl-5 text-amber-800 dark:text-amber-200">
              {[...result.warnings, ...sp.notes].map((w) => <li key={w}>{w}</li>)}
            </ul>
          )}
        </div>
      )}

      <ReturningCustomerBanner controller={sp} disabled={disabled} />

      <ConfirmActionDialog
        open={Boolean(sp.pendingChanges)}
        title="套用後會改掉目前的內容，確定嗎？"
        description="下列已填的內容會被改掉或清空："
        details={
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {(sp.pendingChanges ?? []).map((c) => <li key={`${c.label}-${c.from}`}>{c.label}：{c.from} → {c.to}</li>)}
          </ul>
        }
        confirmLabel="確認覆蓋"
        onCancel={sp.cancelPending}
        onConfirm={sp.confirmPending}
      />
    </section>
  );
};
