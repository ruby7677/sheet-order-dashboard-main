import React from 'react';
import { Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { ManualOptions, ManualOrderInput, ManualStore } from '@/services/manualOrderService';
import { SELF_PICKUP_ADDRESS, TAIWAN_CITIES, TAIWAN_DISTRICTS } from '@/data/taiwanDistricts';

export type ManualOrderFields = Omit<
  ManualOrderInput['order'],
  'requestId' | 'catalogRevision' | 'products' | 'totalAmount' | 'shipping'
>;
export type PaymentChoice = '' | 'bank-unpaid' | 'cash-on-delivery' | 'bank-paid';

const selectClass =
  'h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

interface ManualOrderProductsSectionProps {
  options: ManualOptions | null;
  quantities: Record<string, number>;
  totalUnits: number;
  subtotal: number;
  onSetQuantity: (productId: string, maxLimit: number, next: number) => void;
}

export const ManualOrderProductsSection: React.FC<ManualOrderProductsSectionProps> = ({
  options,
  quantities,
  totalUnits,
  subtotal,
  onSetQuantity,
}) => {
  const [emptyId, setEmptyId] = React.useState<string | null>(null);
  return (
  <section className="rounded-lg border bg-card p-4 sm:p-6">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">1. 商品與數量</h2>
      {totalUnits > 0 && (
        <span className="rounded-full bg-primary/12 px-2.5 py-0.5 text-xs font-semibold text-primary tabular-nums">
          已選 {totalUnits} 份 · 小計 NT$ {subtotal}
        </span>
      )}
    </div>
    <p className="mb-5 text-sm leading-relaxed text-muted-foreground">
      使用加減按鈕或直接輸入數量；不訂購的品項保留 0。可選數量以目前庫存為準。
    </p>
    {!options ? (
      <p role="status">設定載入中…</p>
    ) : (
      <div className="space-y-3">
        {options.products.map((product) => {
          const qty = quantities[product.id] || 0;
          const maxLimit = Math.min(100, product.stock_quantity);
          const soldOut = product.stock_status === 'sold_out' || product.stock_quantity === 0;
          return (
            <div
              key={product.id}
              className="flex flex-wrap items-center justify-between gap-3 border-b pb-3 last:border-0 last:pb-0"
            >
              <div className="min-w-0 flex-1">
                <Label htmlFor={`quantity-${product.id}`} className="font-medium">
                  {product.name}
                </Label>
                <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                  NT$ {product.price}／{product.unit || '條'} · 庫存 {product.stock_quantity}
                </p>
                {!soldOut && qty >= maxLimit && (
                  <p role="status" className="mt-1 text-sm text-muted-foreground">
                    {qty > maxLimit ? '已超過上限' : '已達上限'} {maxLimit} {product.unit || '條'}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-11 w-11 shrink-0"
                  disabled={soldOut || qty <= 0}
                  aria-label={`減少 ${product.name} 數量`}
                  onClick={() => onSetQuantity(product.id, maxLimit, qty - 1)}
                >
                  <Minus className="h-4 w-4" />
                </Button>
                <Input
                  id={`quantity-${product.id}`}
                  aria-label={`${product.name}數量`}
                  className="h-11 w-16 text-center text-base tabular-nums"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={maxLimit}
                  disabled={soldOut}
                  value={emptyId === product.id && qty === 0 ? '' : qty}
                  onChange={(event) => {
                    setEmptyId(event.target.value === '' ? product.id : null);
                    onSetQuantity(product.id, maxLimit, Number(event.target.value));
                  }}
                  onBlur={() => setEmptyId(null)}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-11 w-11 shrink-0"
                  disabled={soldOut || qty >= maxLimit}
                  aria-label={`增加 ${product.name} 數量`}
                  onClick={() => onSetQuantity(product.id, maxLimit, qty + 1)}
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    )}
  </section>
);
};

interface ManualOrderDeliverySectionProps {
  fields: ManualOrderFields;
  options: ManualOptions | null;
  availableDates: string[];
  paymentChoice: PaymentChoice;
  storeQuery: string;
  stores: ManualStore[];
  storeBusy: boolean;
  storeError: string;
  onChangeField: <K extends keyof ManualOrderFields>(key: K, value: ManualOrderFields[K]) => void;
  onChangeDeliveryMethod: (method: ManualOrderFields['deliveryMethod']) => void;
  onChangeDistrict: (district: string) => void;
  onChoosePayment: (choice: PaymentChoice) => void;
  onStoreQueryChange: (next: string) => void;
  onFindStores: () => void;
  onSelectStore: (store: ManualStore) => void;
  /** 智慧貼上帶入、需要確認的欄位（琥珀色標示，手改後消失）。 */
  lowFields?: ReadonlySet<string>;
}

export const ManualOrderDeliverySection: React.FC<ManualOrderDeliverySectionProps> = ({
  fields,
  options,
  availableDates,
  paymentChoice,
  storeQuery,
  stores,
  storeBusy,
  storeError,
  onChangeField,
  onChangeDeliveryMethod,
  onChangeDistrict,
  onChoosePayment,
  onStoreQueryChange,
  onFindStores,
  onSelectStore,
  lowFields,
}) => {
  const isLow = (key: string) => lowFields?.has(key) ?? false;
  const lowClass = (key: string) => (isLow(key) ? ' border-amber-500 ring-1 ring-amber-400' : '');
  const lowHint = (key: string) =>
    isLow(key) ? (
      <p id={`manual-${key}-low`} className="text-sm text-amber-700 dark:text-amber-300">智慧貼上帶入，請確認</p>
    ) : null;
  const textField = (
    key: keyof ManualOrderFields,
    label: string,
    extra: React.InputHTMLAttributes<HTMLInputElement> = {},
    hint?: string
  ) => (
    <div className="space-y-2">
      <Label htmlFor={`manual-${key}`} className="font-medium">
        {label}
      </Label>
      <Input
        id={`manual-${key}`}
        value={fields[key]}
        onChange={(event) => onChangeField(key, event.target.value as never)}
        className={`h-11 text-base${lowClass(key)}`}
        aria-describedby={[hint ? `manual-${key}-help` : '', isLow(key) ? `manual-${key}-low` : ''].filter(Boolean).join(' ') || undefined}
        {...extra}
      />
      {lowHint(key)}
      {hint && (
        <p id={`manual-${key}-help`} className="text-sm leading-relaxed text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );

  return (
    <section className="rounded-lg border bg-card p-4 sm:p-6">
      <h2 className="mb-2 text-lg font-semibold">2. 客戶與配送</h2>
      <p className="mb-5 text-sm leading-relaxed text-muted-foreground">
        請填寫收件人資料，並依配送方式確認地址、門市或自取地點。
      </p>
      <div className="grid items-start gap-x-6 gap-y-6 sm:grid-cols-2">
        {textField('customerName', '客戶姓名', { autoComplete: 'name', maxLength: 100 }, '請填寫收件人完整姓名，方便配送與訂單查詢。')}
        {textField('phone', '電話', { type: 'tel', autoComplete: 'tel', maxLength: 30 }, '請輸入完整電話，包含開頭的 0。')}
        <div className="space-y-2">
          <Label htmlFor="manual-method">配送方式</Label>
          <select
            id="manual-method"
            aria-describedby={isLow('deliveryMethod') ? 'manual-deliveryMethod-low' : undefined}
            className={selectClass + lowClass('deliveryMethod')}
            value={fields.deliveryMethod}
            onChange={(event) => onChangeDeliveryMethod(event.target.value as ManualOrderFields['deliveryMethod'])}
          >
            <option>宅配到府</option>
            <option>7-11門市</option>
            <option>來店自取</option>
          </select>
          {lowHint('deliveryMethod')}
        </div>
        <div className="space-y-2">
          <Label htmlFor="manual-date">到貨／取貨日期</Label>
          <select
            id="manual-date"
            aria-describedby="manual-date-help"
            className={selectClass}
            value={fields.preferredDate}
            onChange={(event) => onChangeField('preferredDate', event.target.value)}
          >
            <option value="">選擇日期</option>
            {availableDates.map((date) => (
              <option key={date}>{date}</option>
            ))}
          </select>
          <p id="manual-date-help" className="text-sm leading-relaxed text-muted-foreground">
            僅列出目前配送方式可選的日期；切換配送方式後請重新選擇。
          </p>
          {options && !availableDates.length && (
            <p className="text-sm text-muted-foreground">目前沒有可選日期，請先確認到貨日期設定。</p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="manual-time">配送／取貨時間</Label>
          <select
            id="manual-time"
            aria-describedby={isLow('preferredTime') ? 'manual-preferredTime-low' : undefined}
            className={selectClass + lowClass('preferredTime')}
            value={fields.preferredTime}
            onChange={(event) => onChangeField('preferredTime', event.target.value as ManualOrderFields['preferredTime'])}
          >
            <option>不指定</option>
            <option>上午</option>
            <option>下午</option>
          </select>
          {lowHint('preferredTime')}
        </div>
        {fields.deliveryMethod === '宅配到府' && (
          <>
            <div className="space-y-2">
              <Label htmlFor="manual-district">縣市</Label>
              <select
                id="manual-district"
                className={selectClass}
                value={fields.district}
                onChange={(event) => onChangeDistrict(event.target.value)}
              >
                <option value="">選擇縣市</option>
                {TAIWAN_CITIES.map((city) => (
                  <option key={city}>{city}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="manual-area">區／鄉／鎮</Label>
              <select
                id="manual-area"
                className={selectClass}
                value={fields.area}
                disabled={!fields.district}
                onChange={(event) => onChangeField('area', event.target.value)}
              >
                <option value="">{fields.district ? '選擇行政區' : '請先選擇縣市'}</option>
                {(TAIWAN_DISTRICTS[fields.district] || []).map((area) => (
                  <option key={area}>{area}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              {textField('address', '詳細地址與門牌', { autoComplete: 'street-address', maxLength: 250 })}
            </div>
          </>
        )}
        {fields.deliveryMethod === '來店自取' && (
          <div className="rounded-md border bg-muted/30 p-4 sm:col-span-2">
            <p className="font-medium">自取地點</p>
            <p className="mt-2 text-sm leading-relaxed">{SELF_PICKUP_ADDRESS}</p>
            <p className="mt-2 text-sm text-muted-foreground">來店自取不收運費；取貨日須在目前檔期內。</p>
          </div>
        )}
        {fields.deliveryMethod === '7-11門市' && (
          <div className="space-y-3 sm:col-span-2">
            <Label htmlFor="manual-store-search">搜尋門市名稱、地址或六碼店號</Label>
            <div className="flex gap-2">
              <Input
                id="manual-store-search"
                aria-describedby={isLow('storeName') ? 'manual-store-help manual-storeName-low' : 'manual-store-help'}
                placeholder="輸入門市名稱、地址或六碼店號"
                className={`h-11 text-base${lowClass('storeName')}`}
                value={storeQuery}
                onChange={(event) => onStoreQueryChange(event.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                className="h-11 shrink-0"
                disabled={storeBusy || !storeQuery.trim()}
                onClick={onFindStores}
              >
                {storeBusy ? '搜尋中…' : '搜尋門市'}
              </Button>
            </div>
            <p id="manual-store-help" className="text-sm leading-relaxed text-muted-foreground">
              搜尋後請點選一筆結果，將門市資料帶入訂單。
            </p>
            {lowHint('storeName')}
            {storeError && (
              <p role="alert" className="text-sm text-destructive">
                {storeError}
              </p>
            )}
            <div className="max-h-64 space-y-2 overflow-y-auto">
              {stores.map((store) => (
                <button
                  key={store.id}
                  type="button"
                  className="block w-full rounded-md border p-3 text-left text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => onSelectStore(store)}
                >
                  {store.name} · {store.id}
                  <span className="mt-1 block text-muted-foreground">{store.address}</span>
                </button>
              ))}
            </div>
            {fields.storeId && (
              <p role="status" className="text-sm">
                已選取：{fields.storeName} · {fields.storeId} · {fields.storeAddress}
              </p>
            )}
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="manual-contact">聯繫方式</Label>
          <select
            id="manual-contact"
            className={selectClass}
            value={fields.contactMethod}
            onChange={(event) => onChangeField('contactMethod', event.target.value as ManualOrderFields['contactMethod'])}
          >
            <option>電話</option>
            <option>Line</option>
            <option>Facebook</option>
          </select>
        </div>
        {fields.contactMethod !== '電話' && textField('socialAccount', '社群帳號名稱', { maxLength: 100 })}
        <div className="space-y-2">
          <Label htmlFor="manual-payment">付款方式與收款狀態</Label>
          <select
            id="manual-payment"
            aria-describedby={isLow('paymentMethod') ? 'manual-payment-help manual-paymentMethod-low' : 'manual-payment-help'}
            className={selectClass + lowClass('paymentMethod')}
            value={paymentChoice}
            onChange={(event) => onChoosePayment(event.target.value as PaymentChoice)}
          >
            <option value="">請選擇付款方式</option>
            <option value="bank-unpaid">銀行轉帳</option>
            <option value="cash-on-delivery">貨到付款</option>
            <option value="bank-paid">銀行轉帳＋已收費</option>
          </select>
          <p id="manual-payment-help" className="text-sm leading-relaxed text-muted-foreground">
            請依實際收款情況選擇；已收到轉帳款項時，請選「銀行轉帳＋已收費」。
          </p>
          {lowHint('paymentMethod')}
          {paymentChoice === 'bank-paid' && (
            <p className="text-sm text-muted-foreground">建立後會記錄付款方式「銀行轉帳」、款項狀態「已收費」。</p>
          )}
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="manual-notes">備註（選填）</Label>
          <Textarea
            id="manual-notes"
            className="min-h-28 resize-y text-base"
            aria-describedby="manual-notes-help"
            placeholder="填寫配送需求或其他需留意的事項"
            value={fields.notes}
            onChange={(event) => onChangeField('notes', event.target.value)}
            maxLength={2000}
          />
          <p id="manual-notes-help" className="text-sm text-muted-foreground">
            沒有補充事項可留空。
          </p>
        </div>
      </div>
    </section>
  );
};
