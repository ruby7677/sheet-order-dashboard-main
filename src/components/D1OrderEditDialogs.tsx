import React, { useEffect, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { Order } from '@/types/order';
import {
  isDefinitiveD1Rejection,
  submitD1OrderPricing,
  updateD1OrderDetails,
  type D1OrderDetailsPatch,
} from '@/services/d1AdminService';
import { useToast } from '@/hooks/use-toast';
export { D1OrderReshipDialog } from './D1OrderReshipDialog';

const DELIVERY_METHODS = ['宅配到府', '7-11門市', '來店自取', '門市取貨'] as const;
const STANDARD_PAYMENTS = ['貨到付款', '銀行轉帳', '店面現金', '補寄（免收款）'] as const;
const STORE_ID_RE = /^\d{6}$/;

function stableOpId(ref: React.MutableRefObject<{ key: string; id: string } | null>, key: string): string {
  if (!ref.current || ref.current.key !== key) {
    ref.current = { key, id: crypto.randomUUID() };
  }
  return ref.current.id;
}

export const D1OrderDetailsDialog: React.FC<{
  order: Order;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}> = ({ order, open, onClose, onSaved }) => {
  const { toast } = useToast();
  const [dueDate, setDueDate] = useState('');
  const [deliveryMethod, setDeliveryMethod] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryTime, setDeliveryTime] = useState('');
  const [storeId, setStoreId] = useState('');
  const [storeName, setStoreName] = useState('');
  const [storeAddress, setStoreAddress] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [customerNote, setCustomerNote] = useState('');
  const [adminNote, setAdminNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const initialRef = useRef<Record<string, string>>({});
  const opRef = useRef<{ key: string; id: string } | null>(null);
  const wasOpenRef = useRef(false);
  const lastOrderIdRef = useRef('');

  useEffect(() => {
    const opening = open && (!wasOpenRef.current || lastOrderIdRef.current !== order.id);
    wasOpenRef.current = open;
    if (!opening) return;
    lastOrderIdRef.current = order.id;
    const snap = {
      dueDate: order.dueDate || '',
      deliveryMethod: order.deliveryMethod || '',
      deliveryAddress: order.deliveryAddress || '',
      deliveryTime: order.deliveryTime || '',
      storeId: order.store_id || '',
      storeName: order.store_name || '',
      storeAddress: order.store_address || '',
      customerName: order.customer.name || '',
      customerPhone: order.customer.phone || '',
      paymentMethod: order.paymentMethod || '',
      customerNote: order.customer_note ?? '',
      adminNote: order.admin_note ?? '',
    };
    initialRef.current = snap;
    setDueDate(snap.dueDate);
    setDeliveryMethod(snap.deliveryMethod);
    setDeliveryAddress(snap.deliveryAddress);
    setDeliveryTime(snap.deliveryTime);
    setStoreId(snap.storeId);
    setStoreName(snap.storeName);
    setStoreAddress(snap.storeAddress);
    setCustomerName(snap.customerName);
    setCustomerPhone(snap.customerPhone);
    setPaymentMethod(snap.paymentMethod);
    setCustomerNote(snap.customerNote);
    setAdminNote(snap.adminNote);
    setError('');
    opRef.current = null;
  }, [open, order]);

  const isStandardMethod = (v: string): v is typeof DELIVERY_METHODS[number] =>
    (DELIVERY_METHODS as readonly string[]).includes(v);

  const handleSave = async () => {
    if (typeof order.revision !== 'number') { setError('訂單版本資訊不足，請重新載入'); return; }
    const init = initialRef.current;
    const patch: D1OrderDetailsPatch = {};

    if (dueDate.trim() !== init.dueDate) patch.due_date = dueDate.trim() || null;
    if (deliveryMethod !== init.deliveryMethod) {
      if (!isStandardMethod(deliveryMethod)) { setError('請選擇標準配送方式'); return; }
      patch.delivery_method = deliveryMethod;
    }
    if (deliveryTime.trim() !== init.deliveryTime) patch.delivery_time = deliveryTime.trim();
    if (customerName.trim() !== init.customerName) patch.customer_name = customerName.trim();
    if (customerPhone.trim() !== init.customerPhone) patch.customer_phone = customerPhone.trim();
    if (paymentMethod.trim() !== init.paymentMethod) {
      if (!paymentMethod.trim()) { setError('請選擇付款方式'); return; }
      patch.payment_method = paymentMethod.trim();
    }
    if (customerNote !== init.customerNote) patch.customer_note = customerNote;
    if (adminNote !== init.adminNote) patch.admin_note = adminNote;

    const methodNow = deliveryMethod || init.deliveryMethod;
    const storeChanged = storeId.trim() !== init.storeId || storeName.trim() !== init.storeName || storeAddress.trim() !== init.storeAddress;
    const addrChanged = deliveryAddress.trim() !== init.deliveryAddress;
    const addressTail = deliveryAddress.trim().match(/(?:^|\D)(\d{6})$/)?.[1];
    if (methodNow === '7-11門市' && (storeChanged || addrChanged || patch.delivery_method)
      && addressTail && addressTail !== storeId.trim()) {
      setError(`地址尾碼 ${addressTail} 與 7-11 店號 ${storeId.trim() || '（未填）'} 不一致，請確認後改為相同店號`);
      return;
    }
    if (patch.delivery_method === '宅配到府' && init.deliveryMethod === '7-11門市') {
      const nextAddress = deliveryAddress.trim();
      const stillStore = !addrChanged || !nextAddress || nextAddress === init.storeAddress.trim()
        || Boolean(init.storeId && addressTail === init.storeId);
      if (stillStore) { setError('由 7-11 改為宅配到府時，請將地址更新為收件人的宅配地址'); return; }
    }
    if (methodNow === '7-11門市' && (storeChanged || patch.delivery_method === '7-11門市')) {
      if (!STORE_ID_RE.test(storeId.trim())) { setError('7-11 店號須為 6 碼數字'); return; }
      patch.store_id = storeId.trim();
      patch.store_name = storeName.trim();
      patch.store_address = storeAddress.trim();
      patch.delivery_address = deliveryAddress.trim();
    } else if (addrChanged) {
      patch.delivery_address = deliveryAddress.trim();
    }

    if (Object.keys(patch).length === 0) { setError('尚未修改任何欄位'); return; }

    setSaving(true);
    setError('');
    const opId = stableOpId(opRef, JSON.stringify({ id: order.id, rev: order.revision, patch }));
    try {
      await updateD1OrderDetails(order.id, order.revision, patch, opId);
      opRef.current = null;
      toast({ title: '已更新訂單詳情', description: `#${order.orderNumber} 詳情已儲存` });
      onSaved();
      onClose();
    } catch (err) {
      if (isDefinitiveD1Rejection(err)) opRef.current = null;
      setError(err instanceof Error ? err.message : '更新詳情失敗，請重試');
    } finally { setSaving(false); }
  };

  const legacyMethod = initialRef.current.deliveryMethod && !isStandardMethod(initialRef.current.deliveryMethod)
    ? initialRef.current.deliveryMethod : '';
  const legacyPayment = initialRef.current.paymentMethod && !(STANDARD_PAYMENTS as readonly string[]).includes(initialRef.current.paymentMethod)
    ? initialRef.current.paymentMethod : '';

  const isSheetImport = order.source === 'sheet_import';

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) onClose(); }}>
      <DialogContent className="flex max-h-[82dvh] flex-col gap-0 p-0 sm:max-w-lg">
        <DialogHeader className="shrink-0 border-b bg-muted/30 px-5 py-4 pr-12 text-left">
          <DialogTitle>編輯訂單詳情 #{order.orderNumber}</DialogTitle>
          <DialogDescription>僅送出異動欄位；不影響未變更的電話或舊資料。</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="d1-edit-due">到貨日期（YYYY-MM-DD）</Label>
              <Input id="d1-edit-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="d1-edit-time">配達時段</Label>
              <Input id="d1-edit-time" value={deliveryTime} onChange={(e) => setDeliveryTime(e.target.value)} placeholder="上午 / 下午 / 不指定" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="d1-edit-method">配送方式</Label>
              <select
                id="d1-edit-method"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={deliveryMethod}
                onChange={(e) => setDeliveryMethod(e.target.value)}
              >
                <option value="">未指定</option>
                {legacyMethod && <option value={legacyMethod}>{legacyMethod}（原值，建議改選標準方式）</option>}
                {DELIVERY_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="d1-edit-pay">付款方式</Label>
              <select
                id="d1-edit-pay"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
              >
                <option value="">未指定</option>
                {legacyPayment && <option value={legacyPayment}>{legacyPayment}（原值）</option>}
                {STANDARD_PAYMENTS.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="d1-edit-name">收件姓名</Label>
              <Input id="d1-edit-name" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="d1-edit-phone">聯絡電話</Label>
              <Input id="d1-edit-phone" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} />
            </div>
          </div>
          {deliveryMethod === '7-11門市' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="d1-edit-store-id">7-11 店號（必填 6 碼）</Label>
                <Input id="d1-edit-store-id" value={storeId} onChange={(e) => setStoreId(e.target.value)} maxLength={6} placeholder="例如 123456" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="d1-edit-store-name">門市名稱</Label>
                <Input id="d1-edit-store-name" value={storeName} onChange={(e) => setStoreName(e.target.value)} maxLength={100} />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="d1-edit-store-addr">門市地址（選填）</Label>
                <Input id="d1-edit-store-addr" value={storeAddress} onChange={(e) => setStoreAddress(e.target.value)} maxLength={250} />
              </div>
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="d1-edit-addr">配送地址／門市顯示</Label>
            <Input id="d1-edit-addr" value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} maxLength={400} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="d1-edit-cnote">客戶備註（對外顯示於託運單）</Label>
            <Input id="d1-edit-cnote" value={customerNote} onChange={(e) => setCustomerNote(e.target.value)} maxLength={2000} />
            {isSheetImport && customerNote.trim() && adminNote.trim() && (
              <p role="status" className="text-xs text-amber-800 dark:text-amber-300">
                填寫客戶備註後，託運單只會列印客戶備註，不再列印匯入原備註；如仍需要請一併抄入。
              </p>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="d1-edit-anote">
              {isSheetImport ? '匯入原備註（客戶備註空白時會列印於託運單）' : '內部管理備註（不對客顯示）'}
            </Label>
            <Input id="d1-edit-anote" value={adminNote} onChange={(e) => setAdminNote(e.target.value)} maxLength={4000} />
          </div>
          {error && <p role="alert" className="text-destructive">{error}</p>}
        </div>
        <DialogFooter className="shrink-0 gap-2 border-t px-5 py-3">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>取消</Button>
          <Button type="button" disabled={saving} onClick={() => void handleSave()}>{saving ? '儲存中…' : '儲存變更'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export const D1OrderPricingDialog: React.FC<{
  order: Order;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}> = ({ order, open, onClose, onSaved }) => {
  const { toast } = useToast();
  const [shipping, setShipping] = useState('0');
  const [adjustment, setAdjustment] = useState('0');
  const [allowTotalChange, setAllowTotalChange] = useState(true);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const opRef = useRef<{ key: string; id: string } | null>(null);
  const wasOpenRef = useRef(false);
  const lastRevRef = useRef<string | number | undefined>(undefined);

  useEffect(() => {
    const opening = open && (!wasOpenRef.current || lastRevRef.current !== order.revision);
    wasOpenRef.current = open;
    if (!opening) return;
    lastRevRef.current = order.revision;
    setShipping(String(typeof order.shipping_cents === 'number' ? order.shipping_cents / 100 : 0));
    setAdjustment(String(typeof order.adjustment_cents === 'number' ? order.adjustment_cents / 100 : 0));
    setAllowTotalChange(true);
    setReason('');
    setError('');
    opRef.current = null;
  }, [open, order]);

  const subtotal = typeof order.subtotal_cents === 'number'
    ? order.subtotal_cents / 100
    : order.items.reduce((s, i) => s + i.subtotal, 0);
  const originalTotal = typeof order.total_cents === 'number' ? order.total_cents / 100 : order.total;
  const previewTotal = subtotal + (Number(shipping) || 0) + (Number(adjustment) || 0);

  const handleSave = async () => {
    if (typeof order.revision !== 'number') { setError('訂單版本資訊不足，請重新載入'); return; }
    if (reason.trim().length < 3) { setError('請填寫至少 3 字的核價或調價原因'); return; }
    if (!allowTotalChange && Math.round(previewTotal * 100) !== Math.round(originalTotal * 100)) {
      setError('未勾選允許變更總金額時，調整後總額不可與原訂單不同');
      return;
    }
    const payload = {
      reason: reason.trim(),
      shipping_cents: Math.round((Number(shipping) || 0) * 100),
      adjustment_cents: Math.round((Number(adjustment) || 0) * 100),
      allow_total_change: allowTotalChange,
    };
    setSaving(true);
    setError('');
    const opId = stableOpId(opRef, JSON.stringify({ id: order.id, rev: order.revision, payload }));
    try {
      await submitD1OrderPricing(order.id, order.revision, payload, opId);
      opRef.current = null;
      toast({ title: '核價／調價已儲存', description: `#${order.orderNumber} 金額已更新` });
      onSaved();
      onClose();
    } catch (err) {
      if (isDefinitiveD1Rejection(err)) opRef.current = null;
      setError(err instanceof Error ? err.message : '核價／調價失敗，請重試');
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) onClose(); }}>
      <DialogContent className="flex max-h-[82dvh] flex-col gap-0 p-0 sm:max-w-md">
        <DialogHeader className="shrink-0 border-b bg-muted/30 px-5 py-4 pr-12 text-left">
          <DialogTitle>核價／人工調價 #{order.orderNumber}</DialogTitle>
          <DialogDescription>調整運費或人工折讓／加價金額（需具核價權限並留存原因）。</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm">
          <div className="rounded-md border bg-muted/40 p-3 tabular-nums">
            <div className="flex justify-between"><span>商品小計</span><span>NT$ {subtotal}</span></div>
            <div className="flex justify-between text-muted-foreground"><span>原總金額</span><span>NT$ {originalTotal}</span></div>
            <div className="mt-1 flex justify-between font-semibold"><span>預估新總計</span><span>NT$ {previewTotal}</span></div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="d1-price-ship">運費（元）</Label>
            <Input id="d1-price-ship" type="number" min="0" step="1" value={shipping} onChange={(e) => setShipping(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="d1-price-adj">人工調價（元，可負數折讓）</Label>
            <Input id="d1-price-adj" type="number" step="1" value={adjustment} onChange={(e) => setAdjustment(e.target.value)} />
          </div>
          <label className="flex min-h-10 cursor-pointer items-center gap-2">
            <input type="checkbox" checked={allowTotalChange} onChange={(e) => setAllowTotalChange(e.target.checked)} />
            <span>允許變更訂單總金額</span>
          </label>
          <div className="space-y-1">
            <Label htmlFor="d1-price-reason">調價原因（至少 3 字）</Label>
            <Input id="d1-price-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="例如：滿額免運人工折讓" />
          </div>
          {error && <p role="alert" className="text-destructive">{error}</p>}
        </div>
        <DialogFooter className="shrink-0 gap-2 border-t px-5 py-3">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>取消</Button>
          <Button type="button" disabled={saving} onClick={() => void handleSave()}>{saving ? '儲存中…' : '確認調價'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
