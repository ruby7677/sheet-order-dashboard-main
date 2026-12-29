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
import { clearOrderCache, initializeOrderPricing } from '@/services/orderService';
import { isDefinitiveD1Rejection, isD1Order, submitD1OrderPricing } from '@/services/d1AdminService';

interface Product {
  id: string;
  name: string;
  price: number;
}

const aliases: Record<string, string> = {
  radish: '原味蘿蔔糕',
  taro: '芋頭粿',
  hongkong: '台式鹹蘿蔔糕',
};

export default function HistoricalPriceSetup({
  order,
  open,
  onClose,
  onSaved,
}: {
  order: Order;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [products, setProducts] = useState<Product[]>([]);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [shipping, setShipping] = useState('0');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const opRef = useRef<{ key: string; id: string } | null>(null);
  const d1Mode = isD1Order(order);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setError('');
    setConfirmed(false);
    setReason('');
    opRef.current = null;
    fetch('/api/settings/products', { credentials: 'same-origin' })
      .then(async (r) => {
        if (!r.ok) throw Error('商品資料暫時無法讀取');
        return r.json();
      })
      .then((data) => {
        if (!active) return;
        const values: Product[] = data.data;
        setProducts(values);
        setPrices(
          Object.fromEntries(
            values.map((p) => [
              p.id,
              order.items.some((i) => i.product === (aliases[p.id] || p.name)) ? '' : String(p.price),
            ])
          )
        );
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [open, order]);

  const name = (p: Product) => aliases[p.id] || p.name;
  const matchProduct = (item: Order['items'][number]) =>
    products.find((p) => (item.product_id && p.id === item.product_id) || name(p) === item.product || p.name === item.product);
  const preview =
    order.items.reduce((sum, item) => {
      const product = matchProduct(item);
      return sum + Number(product ? prices[product.id] || 0 : 0) * item.quantity;
    }, 0) + Number(shipping || 0);
  const diff = Math.round((preview - order.total) * 100) / 100;

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      if (!confirmed || reason.trim().length < 3) throw Error('請核對成交紀錄並填寫原因（至少 3 個字）');
      if (d1Mode) {
        if (typeof order.revision !== 'number') throw Error('訂單版本資訊不足，請重新載入');
        const mappedItems = order.items.map((item) => {
          const product = matchProduct(item);
          if (!product) throw Error(`無法對應商品「${item.product}」，請先確認商品目錄`);
          const unit = Number(prices[product.id]);
          if (prices[product.id] === '' || !Number.isFinite(unit) || unit < 0) {
            throw Error(`請填寫「${name(product)}」的有效單價`);
          }
          return {
            product_id: product.id,
            product_name: name(product),
            unit_price_cents: Math.round(unit * 100),
            quantity: item.quantity,
          };
        });
        const shippingVal = Number(shipping);
        if (!Number.isFinite(shippingVal) || shippingVal < 0) throw Error('請填寫有效的原運費');
        const payload = {
          items: mappedItems,
          shipping_cents: Math.round(shippingVal * 100),
          allow_total_change: false,
          reason: reason.trim(),
        };
        const key = JSON.stringify({ id: order.id, rev: order.revision, payload });
        if (!opRef.current || opRef.current.key !== key) {
          opRef.current = { key, id: crypto.randomUUID() };
        }
        try {
          await submitD1OrderPricing(order.id, order.revision, payload, opRef.current.id);
          opRef.current = null;
          clearOrderCache();
        } catch (err) {
          if (isDefinitiveD1Rejection(err)) opRef.current = null;
          throw err;
        }
      } else {
        if (
          products.some(
            (p) => prices[p.id] === '' || !Number.isFinite(Number(prices[p.id])) || Number(prices[p.id]) < 0
          )
        ) {
          throw Error('請填寫所有商品的有效單價');
        }
        await initializeOrderPricing(
          order.id,
          order.revision,
          products.map((p) => ({
            product: name(p),
            product_id: p.id,
            unit_price: Number(prices[p.id]),
          })),
          Number(shipping),
          reason
        );
      }
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失敗');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && !saving) onClose();
      }}
    >
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 p-0 sm:max-w-lg">
        <DialogHeader className="shrink-0 border-b px-4 py-4 pr-14 text-left sm:px-6">
          <DialogTitle>確認歷史成交單價</DialogTitle>
          <DialogDescription>
            已訂購商品請依原成交紀錄填寫；未訂購商品預填目前售價供後續追加使用，加總須符合原訂單金額。
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
          {products.map((p) => (
            <div key={p.id} className="space-y-1">
              <Label htmlFor={`hist-price-${p.id}`}>
                {name(p)}
                {order.items.some((i) => i.product === name(p)) ? '（原訂購商品）' : '（追加參考單價）'}
              </Label>
              <Input
                id={`hist-price-${p.id}`}
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                className="h-11 text-base tabular-nums sm:h-10 sm:text-sm"
                value={prices[p.id] || ''}
                onChange={(e) => setPrices((v) => ({ ...v, [p.id]: e.target.value }))}
              />
            </div>
          ))}

          <div className="space-y-1">
            <Label htmlFor="hist-shipping">原運費</Label>
            <Input
              id="hist-shipping"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              className="h-11 text-base tabular-nums sm:h-10 sm:text-sm"
              value={shipping}
              onChange={(e) => setShipping(e.target.value)}
            />
          </div>

          <div className="rounded-lg border bg-muted/40 p-3 text-sm tabular-nums">
            <div className="flex items-center justify-between">
              <span>核對加總</span>
              <span className="font-semibold">NT$ {preview}</span>
            </div>
            <div className="mt-1 flex items-center justify-between text-muted-foreground">
              <span>原訂單金額</span>
              <span>NT$ {order.total}</span>
            </div>
            {diff !== 0 && (
              <p className="mt-1.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                與原訂單差額：{diff > 0 ? `+NT$ ${diff}` : `-NT$ ${Math.abs(diff)}`}
              </p>
            )}
          </div>

          <div className="space-y-1">
            <Label htmlFor="hist-reason">核對依據與原因（至少 3 個字）</Label>
            <Input
              id="hist-reason"
              className="h-11 text-base sm:h-10 sm:text-sm"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={300}
            />
          </div>

          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>我已確認成交單價與原運費</span>
          </label>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>

        <DialogFooter className="shrink-0 flex-row gap-2 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:justify-end sm:px-6">
          <Button
            type="button"
            variant="outline"
            className="h-11 flex-1 sm:h-10 sm:flex-none"
            disabled={saving}
            onClick={onClose}
          >
            取消
          </Button>
          <Button
            type="button"
            className="h-11 flex-1 sm:h-10 sm:flex-none"
            onClick={() => void save()}
            disabled={saving || !confirmed || !products.length}
          >
            {saving ? '保存中…' : '保存已確認的單價'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
