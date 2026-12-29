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
import { createD1ReshipOrder, isDefinitiveD1Rejection, type D1ReshipPayload } from '@/services/d1AdminService';
import { useToast } from '@/hooks/use-toast';

const DELIVERY_METHODS = ['宅配到府', '7-11門市', '來店自取', '門市取貨'] as const;
const RESHIP_PAYMENT_OPTIONS = ['補寄（免收款）', '銀行轉帳', '店面現金'] as const;
const STORE_ID_RE = /^\d{6}$/;

interface CatalogProductOption {
  id: string;
  name: string;
  price: number;
}

interface PendingReship {
  operation_id: string;
  payload: D1ReshipPayload;
}

const pendingKey = (parentOrderId: string) => `lopokao-d1-reship:${parentOrderId}`;

/** 讀取結果待確認的補寄紀錄；紀錄損毀時拋錯，由畫面停用送出以免重複建單。 */
function readPendingReship(parentOrderId: string): PendingReship | null {
  const raw = sessionStorage.getItem(pendingKey(parentOrderId));
  if (raw === null) return null;
  const parsed = JSON.parse(raw) as PendingReship | null;
  if (typeof parsed?.operation_id !== 'string' || !Array.isArray(parsed.payload?.items)) {
    throw new Error('INVALID_PENDING_RESHIP');
  }
  return parsed;
}

export const D1OrderReshipDialog: React.FC<{
  order: Order;
  open: boolean;
  onClose: () => void;
  onCreated: (reshipOrderNumber: string) => void;
}> = ({ order, open, onClose, onCreated }) => {
  const { toast } = useToast();
  // null 代表尚未成功載入；此時一律停用送出，避免送出畫面上看不到的數量。
  const [products, setProducts] = useState<CatalogProductOption[] | null>(null);
  const [productsError, setProductsError] = useState('');
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [dueDate, setDueDate] = useState('');
  const [deliveryMethod, setDeliveryMethod] = useState<string>('宅配到府');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [storeId, setStoreId] = useState('');
  const [storeName, setStoreName] = useState('');
  const [storeAddress, setStoreAddress] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<string>('補寄（免收款）');
  const [reason, setReason] = useState('');
  const [adminNote, setAdminNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<PendingReship | null>(null);
  const [recordBroken, setRecordBroken] = useState(false);
  const wasOpenRef = useRef(false);
  const lastOrderIdRef = useRef('');

  useEffect(() => {
    const opening = open && (!wasOpenRef.current || lastOrderIdRef.current !== order.id);
    wasOpenRef.current = open;
    if (!opening) return;
    lastOrderIdRef.current = order.id;
    let saved: PendingReship | null = null;
    let broken = false;
    try { saved = readPendingReship(order.id); } catch { broken = true; }
    setPending(saved);
    setRecordBroken(broken);
    setError(broken ? '先前的補寄紀錄無法讀取，為避免重複建單已停用送出；請先核對此訂單的關聯補寄單。' : '');

    const initialQty: Record<string, number> = {};
    if (saved) {
      const { payload } = saved;
      for (const item of payload.items) initialQty[item.product_id] = item.quantity;
      setDueDate(payload.due_date);
      setDeliveryMethod(payload.delivery_method ?? '宅配到府');
      setDeliveryAddress(payload.delivery_address ?? '');
      setStoreId(payload.store_id ?? '');
      setStoreName(payload.store_name ?? '');
      setStoreAddress(payload.store_address ?? '');
      setPaymentMethod(payload.payment_method ?? '補寄（免收款）');
      setReason(payload.reason);
      setAdminNote(payload.admin_note ?? '');
    } else {
      for (const item of order.items) {
        if (item.product_id) initialQty[item.product_id] = 1;
      }
      setDueDate('');
      setDeliveryMethod((DELIVERY_METHODS as readonly string[]).includes(order.deliveryMethod) ? order.deliveryMethod : '宅配到府');
      setDeliveryAddress(order.deliveryAddress || '');
      setStoreId(order.store_id || '');
      setStoreName(order.store_name || '');
      setStoreAddress(order.store_address || '');
      setPaymentMethod('補寄（免收款）');
      setReason('');
      setAdminNote('');
    }
    setQuantities(initialQty);
  }, [open, order]);

  // 只依賴訂單識別碼：父層換新 order 物件時不可中斷進行中的商品請求。
  useEffect(() => {
    if (!open) return;
    let active = true;
    setProducts(null);
    setProductsError('');
    fetch('/api/settings/products', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('LOAD_FAILED'))))
      .then((body) => {
        if (!Array.isArray(body?.data)) throw new Error('LOAD_FAILED');
        if (active) setProducts(body.data as CatalogProductOption[]);
      })
      .catch(() => { if (active) setProductsError('無法載入商品清單，請關閉後重新開啟'); });
    return () => { active = false; };
  }, [open, order.id]);

  const locked = pending !== null;

  /** 驗證表單並產生 payload；驗證失敗時顯示原因並回傳 null。 */
  const buildPayload = (catalog: CatalogProductOption[]): D1ReshipPayload | null => {
    const fail = (message: string) => { setError(message); return null; };
    if (!dueDate.trim()) return fail('請選擇補寄到貨日期');
    if (paymentMethod.trim() === '貨到付款') return fail('零元補寄單禁止使用貨到付款');
    if (reason.trim().length < 3) return fail('請填寫至少 3 字的補寄原因');
    const isStore = deliveryMethod === '7-11門市';
    if (isStore && !STORE_ID_RE.test(storeId.trim())) return fail('7-11 補寄須填寫 6 碼店號');
    if ((deliveryMethod === '宅配到府' || isStore) && !deliveryAddress.trim()) return fail('請填寫補寄配送地址／門市');
    const items = catalog
      .map((p) => ({ product_id: p.id, quantity: quantities[p.id] ?? 0 }))
      .filter(({ quantity }) => Number.isInteger(quantity) && quantity > 0);
    if (items.length === 0) return fail('請至少選擇 1 項補寄商品與數量');
    return {
      due_date: dueDate.trim(),
      items,
      delivery_method: deliveryMethod as typeof DELIVERY_METHODS[number],
      delivery_address: deliveryAddress.trim(),
      ...(isStore ? { store_id: storeId.trim(), store_name: storeName.trim(), store_address: storeAddress.trim() } : {}),
      payment_method: paymentMethod.trim(),
      reason: reason.trim(),
      ...(adminNote.trim() ? { admin_note: adminNote.trim() } : {}),
    };
  };

  const handleSubmit = async () => {
    if (saving || !products || recordBroken) return;
    const isRetry = pending !== null;
    let record = pending;
    if (!record) {
      const payload = buildPayload(products);
      if (!payload) return;
      record = { operation_id: crypto.randomUUID(), payload };
      try {
        // 送出前先落地，重新整理或關閉視窗後仍能沿用同一 operation_id。
        sessionStorage.setItem(pendingKey(order.id), JSON.stringify(record));
      } catch {
        setError('瀏覽器無法保存操作紀錄，為避免重複建單未送出');
        return;
      }
    }

    setSaving(true);
    setError('');
    let orderNumber: string;
    try {
      const res = await createD1ReshipOrder(order.id, record.payload, record.operation_id);
      if (!res.order_number) throw new Error('補寄單建立結果尚待確認，請以原內容重試');
      orderNumber = res.order_number;
    } catch (err) {
      // 只有首次送出就遭明確業務拒絕才可解鎖；重試中的拒絕與限速碼都保留原紀錄。
      if (!isRetry && isDefinitiveD1Rejection(err)) {
        sessionStorage.removeItem(pendingKey(order.id));
        setPending(null);
      } else {
        setPending(record);
      }
      setError(err instanceof Error ? err.message : '建立補寄單結果尚待確認，請以原內容重試');
      return;
    } finally { setSaving(false); }

    sessionStorage.removeItem(pendingKey(order.id));
    setPending(null);
    toast({ title: '已建立零元補寄單', description: `補寄單號：${orderNumber}` });
    onCreated(orderNumber);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) onClose(); }}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 p-0 sm:max-w-lg">
        <DialogHeader className="shrink-0 border-b px-5 py-4 text-left">
          <DialogTitle>建立漏寄零元補寄單（原單 #{order.orderNumber}）</DialogTitle>
          <DialogDescription>補寄單金額固定 NT$ 0、會原子扣減庫存，且不可選擇貨到付款。</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm">
          {locked && (
            <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
              此筆補寄結果尚待確認，內容已鎖定；請以原內容重試，系統會沿用同一操作識別，不會重複建單或扣庫存。
            </p>
          )}
          <fieldset disabled={locked || saving} className="min-w-0 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="d1-reship-due">補寄到貨日（必填）</Label>
              <Input id="d1-reship-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="d1-reship-pay">付款方式（禁貨到付款）</Label>
              <select id="d1-reship-pay" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                {RESHIP_PAYMENT_OPTIONS.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="d1-reship-method">配送方式</Label>
              <select id="d1-reship-method" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={deliveryMethod} onChange={(e) => setDeliveryMethod(e.target.value)}>
                {DELIVERY_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            {deliveryMethod === '7-11門市' && (
              <>
                <div className="space-y-1">
                  <Label htmlFor="d1-reship-store">7-11 店號（必填 6 碼）</Label>
                  <Input id="d1-reship-store" value={storeId} onChange={(e) => setStoreId(e.target.value)} maxLength={6} />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="d1-reship-store-name">門市名稱</Label>
                  <Input id="d1-reship-store-name" value={storeName} onChange={(e) => setStoreName(e.target.value)} maxLength={100} />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="d1-reship-store-addr">門市地址（換店請一併更新）</Label>
                  <Input id="d1-reship-store-addr" value={storeAddress} onChange={(e) => setStoreAddress(e.target.value)} maxLength={250} />
                </div>
              </>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="d1-reship-addr">配送地址／門市（必填）</Label>
            <Input id="d1-reship-addr" value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} maxLength={400} />
          </div>
          <div className="space-y-1.5">
            <Label>補寄商品與數量</Label>
            <div className="space-y-1.5 rounded-md border p-2.5">
              {products?.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2">
                  <span>{p.name}</span>
                  <Input
                    type="number" min="0" max="100"
                    className="h-9 w-24 text-right tabular-nums"
                    aria-label={`${p.name} 補寄數量`}
                    value={quantities[p.id] ?? 0}
                    onChange={(e) => setQuantities((prev) => ({ ...prev, [p.id]: Math.max(0, Number(e.target.value) || 0) }))}
                  />
                </div>
              ))}
              {!products && !productsError && <p className="text-xs text-muted-foreground">載入商品中…</p>}
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="d1-reship-reason">補寄原因（至少 3 字）</Label>
            <Input id="d1-reship-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="例如：少寄芋頭粿 1 條" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="d1-reship-note">內部備註（選填）</Label>
            <Input id="d1-reship-note" value={adminNote} onChange={(e) => setAdminNote(e.target.value)} maxLength={4000} />
          </div>
          </fieldset>
          {productsError && <p role="alert" className="text-destructive">{productsError}</p>}
          {error && <p role="alert" className="text-destructive">{error}</p>}
        </div>
        <DialogFooter className="shrink-0 gap-2 border-t px-5 py-3">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>取消</Button>
          <Button type="button" disabled={saving || !products || recordBroken} onClick={() => void handleSubmit()}>
            {saving ? '建立中…' : locked ? '以原內容重試' : '建立零元補寄單'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
