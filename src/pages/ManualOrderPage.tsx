import React, { useEffect, useRef, useState } from 'react';
import type { CustomerWithStats } from '@/types/customer';
import { canonicalizePhone } from '@/services/orderService';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/components/AuthProvider';
import ConfirmActionDialog from '@/components/ConfirmActionDialog';
import {
  ManualOrderDeliverySection,
  ManualOrderProductsSection,
  type ManualOrderFields,
  type PaymentChoice,
} from '@/components/ManualOrderFormSections';
import { ManualOrderReceiptView, ManualOrderReviewSection } from '@/components/ManualOrderReviewSection';
import {
  beginAnotherManualOrder,
  discardUnrecoverableManualPending,
  getManualOptions,
  hasManualPending,
  recoverManualDraft,
  retryManualOrder,
  submitManualOrder,
} from '@/services/manualOrderService';
import type { ManualOptions, ManualReceipt } from '@/services/manualOrderService';
import { useManualStoreSearch } from '@/hooks/useManualStoreSearch';
import { useSmartPaste } from '@/hooks/useSmartPaste';
import { SmartPastePanel } from '@/components/manual/SmartPastePanel';
import { DuplicateOrderNotice } from '@/components/manual/DuplicateOrderNotice';
import { useDuplicateOrderCheck } from '@/hooks/useDuplicateOrderCheck';
import { SELF_PICKUP_ADDRESS } from '@/data/taiwanDistricts';
import {
  getAvailableManualDates,
  INITIAL_MANUAL_FIELDS,
  validateManualOrderForm,
} from '@/lib/manualOrderForm';

interface ManualOrderPageProps {
  onCreated?: () => void;
  initialCustomer?: Pick<CustomerWithStats, 'name' | 'phone' | 'normalizedPhone'>;
}

export default function ManualOrderPage({ onCreated, initialCustomer }: ManualOrderPageProps = {}) {
  const prefill = useRef(initialCustomer);
  const { user } = useAuth();
  const email = user?.email || user?.username || '';
  const [options, setOptions] = useState<ManualOptions | null>(null);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState('');
  const [optionsVersion, setOptionsVersion] = useState(0);
  const reloadOptions = () => setOptionsVersion((version) => version + 1);
  const [fields, setFields] = useState<ManualOrderFields>(INITIAL_MANUAL_FIELDS);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [sendSms, setSendSms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [receipt, setReceipt] = useState<ManualReceipt | null>(null);
  const [error, setError] = useState('');
  const [paymentChoice, setPaymentChoice] = useState<PaymentChoice>('');
  const [originalQuote, setOriginalQuote] = useState<{ total: number; shipping: number } | null>(null);
  const [restored, setRestored] = useState(false);
  const [review, setReview] = useState(false);
  const storeSearch = useManualStoreSearch(fields.deliveryMethod);
  const abortStoreSearch = storeSearch.abort;
  const lock = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);

  const change = <K extends keyof ManualOrderFields>(key: K, value: ManualOrderFields[K]) =>
    setFields((previous) => ({ ...previous, [key]: value }));

  const choosePayment = (choice: PaymentChoice) => {
    setPaymentChoice(choice);
    if (choice === 'cash-on-delivery') {
      setFields((previous) => ({ ...previous, paymentMethod: '貨到付款', paymentStatus: '未收費' }));
    } else {
      setFields((previous) => ({
        ...previous,
        paymentMethod: '銀行轉帳',
        paymentStatus: choice === 'bank-paid' ? '已收費' : '未收費',
      }));
    }
  };

  useEffect(() => {
    let current = true;
    const boot = async () => {
      setOptionsLoading(true);
      setOptionsError('');
      try {
        const value = await getManualOptions();
        if (!current) return;
        setOptions(value);
      } catch (e) {
        if (current) {
          setOptionsError(e instanceof Error && e.message ? e.message : '設定讀取失敗');
          setOptionsLoading(false);
        }
        return;
      }
      try {
        const customer = prefill.current;
        prefill.current = undefined;
        if (hasManualPending(email)) {
          if (current) setPending(true);
          const original = await recoverManualDraft(email);
          if (current && original) {
            const { requestId: _id, catalogRevision: _revision, products, totalAmount, shipping, ...rest } = original.order;
            setFields({ ...rest, paymentStatus: rest.paymentStatus ?? '未收費' });
            setPaymentChoice(
              rest.paymentMethod === '貨到付款'
                ? 'cash-on-delivery'
                : rest.paymentStatus === '已收費'
                  ? 'bank-paid'
                  : 'bank-unpaid'
            );
            setQuantities(products);
            setSendSms(original.send_sms);
            setOriginalQuote({ total: totalAmount, shipping });
            setRestored(true);
          }
        } else if (customer) {
          const phone = customer.normalizedPhone ?? canonicalizePhone(customer.phone) ?? customer.phone;
          setFields({ ...INITIAL_MANUAL_FIELDS, customerName: customer.name, phone: phone.replace(/^\+886/, '0') });
        }
      } catch (e) {
        if (current) setError(e instanceof Error ? e.message : '待確認手抄單讀取失敗');
      } finally {
        if (current) setOptionsLoading(false);
      }
    };
    void boot();
    return () => {
      current = false;
      abortStoreSearch();
    };
  }, [email, optionsVersion, abortStoreSearch]);

  useEffect(() => {
    if (!pending) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);

  const selectedItems = (options?.products || [])
    .filter((product) => (quantities[product.id] || 0) > 0)
    .map((product) => ({
      id: product.id,
      name: product.name,
      unit: product.unit || '條',
      price: product.price,
      quantity: quantities[product.id] || 0,
      subtotal: Math.round(product.price * 100 * (quantities[product.id] || 0)) / 100,
    }));

  const totalUnits = selectedItems.reduce((sum, item) => sum + item.quantity, 0);
  const calculated =
    (options?.products || []).reduce(
      (sum, product) => sum + Math.round(product.price * 100) * (quantities[product.id] || 0),
      0
    ) / 100;
  const subtotal = pending && originalQuote ? originalQuote.total - originalQuote.shipping : calculated;
  const shipping =
    pending && originalQuote
      ? originalQuote.shipping
      : subtotal === 0 || fields.deliveryMethod === '來店自取' || subtotal >= 350
        ? 0
        : 100;
  const total = subtotal + shipping;
  const availableDates = getAvailableManualDates(options, fields.deliveryMethod);
  const disabled = busy || optionsLoading || (pending && restored);
  const duplicateCheck = useDuplicateOrderCheck();
  const resetDuplicateCheck = duplicateCheck.reset;
  useEffect(() => {
    if (!review) resetDuplicateCheck(); // 離開核對（返回修改、送出）時作廢查詢與舊結果
  }, [review, resetDuplicateCheck]);
  const smartPaste = useSmartPaste({
    options, fields, quantities, paymentChoice, setFields, setQuantities, choosePayment, storeQuery: storeSearch.storeQuery,
    searchStore: (query) => { storeSearch.changeStoreQuery(query); void storeSearch.findStores(query); },
    disabledReason: pending ? '上一張手抄單結果尚待確認，暫停智慧貼上' : review ? '核對中，返回修改後才能使用智慧貼上'
      : disabled || !options || options.readOnly ? '手抄單設定讀取中或尚未啟用' : null,
    lockKey: `${review}|${pending}|${restored}`,
  });

  const setProductQuantity = (productId: string, maxLimit: number, next: number) => {
    const clamped = Math.max(0, Math.min(maxLimit, Number.isFinite(next) ? Math.floor(next) : 0));
    setQuantities((previous) => ({ ...previous, [productId]: clamped }));
  };

  function report(message: string) {
    setError(message);
    setTimeout(() => errorRef.current?.focus(), 0);
  }

  function validate(): boolean {
    const message = validateManualOrderForm({
      options,
      fields,
      quantities,
      subtotal,
      availableDates,
      paymentChoice,
    });
    if (message) {
      report(message);
      return false;
    }
    return true;
  }

  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const result =
        pending && restored
          ? await retryManualOrder(email)
          : await submitManualOrder(
              email,
              {
                ...fields,
                catalogRevision: options!.revision,
                products: Object.fromEntries(Object.entries(quantities).filter(([, quantity]) => quantity > 0)),
                totalAmount: total,
                shipping,
              },
              sendSms
            );
      setReceipt(result);
      setPending(false);
      setReview(false);
      onCreated?.();
    } catch (e) {
      setReview(false);
      const unresolved = hasManualPending(email);
      setPending(unresolved);
      report(e instanceof Error ? e.message : '入單結果尚待確認');
      if (unresolved) {
        try {
          const original = await recoverManualDraft(email);
          if (original) {
            setOriginalQuote({ total: original.order.totalAmount, shipping: original.order.shipping });
            setRestored(true);
          }
        } catch {
          /* Keep identity; only matching original data may be re-entered. */
        }
      } else {
        setOriginalQuote(null);
        setRestored(false);
        reloadOptions();
      }
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  function confirmDiscardPending() {
    try {
      discardUnrecoverableManualPending(email);
      setPending(false);
      setRestored(false);
      setOriginalQuote(null);
      setError('');
      setConfirmDiscardOpen(false);
    } catch (e) {
      setConfirmDiscardOpen(false);
      report(e instanceof Error ? e.message : '無法放棄待確認');
    }
  }

  async function another() {
    try {
      beginAnotherManualOrder(email);
      setReceipt(null);
      setFields(INITIAL_MANUAL_FIELDS);
      setPaymentChoice('');
      setQuantities({});
      setSendSms(false);
      setOriginalQuote(null);
      setRestored(false);
      setError('');
      storeSearch.reset();
      smartPaste.reset();
      setOptions(null);
      reloadOptions();
    } catch (e) {
      report(e instanceof Error ? e.message : '設定讀取失敗');
    }
  }

  if (receipt) {
    return <ManualOrderReceiptView receipt={receipt} sendSms={sendSms} onAnother={() => void another()} />;
  }

  return (
    <section className="mx-auto max-w-5xl space-y-6 pb-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">手抄單</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            代客填寫商品與配送資料，核對後再建立訂單；成功後會扣除庫存。
          </p>
        </div>
        <Button
          variant="outline"
          className="min-h-11 shrink-0"
          disabled={disabled || review}
          onClick={reloadOptions}
        >
          {optionsLoading ? '讀取中…' : optionsError ? '立即重試' : '重新讀取設定'}
        </Button>
      </header>

      {optionsError && (
        <p role="alert" className="text-sm text-destructive">設定讀取失敗，請重試。{optionsError}</p>
      )}

      {error && (
        <div
          ref={errorRef}
          tabIndex={-1}
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {pending && (
        <div
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-100"
        >
          <p>
            {restored
              ? '上一張結果尚待確認。資料暫時鎖定；下方按鈕只會核對原單，不會重新報價或建立另一張。'
              : '上一張結果尚待確認，尚無可恢復的原單。請保留原頁，或依原內容重填核對；系統會沿用原識別碼，內容不同時不會送出。'}
          </p>
          {!restored && (
            <Button
              type="button"
              variant="outline"
              className="mt-3 min-h-11"
              disabled={busy}
              onClick={() => setConfirmDiscardOpen(true)}
            >
              放棄待確認（原單無法恢復）
            </Button>
          )}
        </div>
      )}

      {options?.readOnly && <p role="status">手抄單尚未啟用，目前只能查看設定。</p>}

      <SmartPastePanel controller={smartPaste} options={options} total={total} />

      {(!optionsError || options) && <form
        onSubmit={(event) => {
          event.preventDefault();
          if (pending && restored) {
            void save();
            return;
          }
          if (validate()) {
            setError('');
            setReview(true);
            duplicateCheck.check({ phone: fields.phone, preferredDate: fields.preferredDate, quantities }, options?.products ?? []);
          }
        }}
        className="space-y-6"
      >
        <fieldset disabled={disabled || review} className="space-y-6">
          <ManualOrderProductsSection
            options={options}
            quantities={quantities}
            totalUnits={totalUnits}
            subtotal={subtotal}
            onSetQuantity={(id, max, next) => { smartPaste.markTouched(`q:${id}`); setProductQuantity(id, max, next); }}
          />

          <ManualOrderDeliverySection
            fields={fields}
            options={options}
            availableDates={availableDates}
            paymentChoice={paymentChoice}
            storeQuery={storeSearch.storeQuery}
            stores={storeSearch.stores}
            storeBusy={storeSearch.storeBusy}
            storeError={storeSearch.storeError}
            onChangeField={(key, value) => { smartPaste.markTouched(key); change(key, value); }}
            lowFields={smartPaste.lowFields}
            onChangeDeliveryMethod={(method) => {
              smartPaste.markTouched('deliveryMethod');
              setFields((previous) => ({
                ...previous,
                deliveryMethod: method,
                preferredDate: '',
                district: '',
                area: '',
                address: method === '來店自取' ? SELF_PICKUP_ADDRESS : '',
                storeName: '',
                storeAddress: '',
                storeId: '',
              }));
              storeSearch.clearResults();
            }}
            onChangeDistrict={(district) => {
              smartPaste.markTouched('district');
              setFields((previous) => ({ ...previous, district, area: '' }));
            }}
            onChoosePayment={(choice) => { smartPaste.markTouched('paymentChoice'); choosePayment(choice); }}
            onStoreQueryChange={(next) => { smartPaste.markTouched('storeQuery'); storeSearch.changeStoreQuery(next); }}
            onFindStores={() => void storeSearch.findStores()}
            onSelectStore={(store) => {
              setFields((previous) => ({
                ...previous,
                storeId: store.id,
                storeName: store.name,
                storeAddress: store.address,
              }));
              storeSearch.clearResults();
            }}
          />

          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border p-4 text-sm">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={sendSms}
              onChange={(event) => setSendSms(event.target.checked)}
            />
            發送訂單簡訊（每日上限 100 筆；未勾選則不發送）
          </label>
        </fieldset>

        {review && <DuplicateOrderNotice state={duplicateCheck.state} onRecheck={duplicateCheck.recheck} disabled={busy} />}
        <ManualOrderReviewSection
          fields={fields}
          selectedItems={selectedItems}
          totalUnits={totalUnits}
          subtotal={subtotal}
          shipping={shipping}
          total={total}
          sendSms={sendSms}
          pending={pending}
          review={review}
          busy={busy}
          submitDisabled={busy || optionsLoading || (!pending && (!options || options.readOnly))}
          onConfirmSave={() => void save()}
          onBackToEdit={() => setReview(false)}
        />
      </form>}

      <ConfirmActionDialog
        open={confirmDiscardOpen}
        title="放棄這張待確認的手抄單？"
        description="只在確定它沒有入單時使用：請先到「待辦對帳」或訂單列表查看是否已有這張單。放棄後可重新填寫新單。"
        confirmLabel="確認放棄"
        busy={busy}
        onCancel={() => setConfirmDiscardOpen(false)}
        onConfirm={confirmDiscardPending}
      />
    </section>
  );
}
