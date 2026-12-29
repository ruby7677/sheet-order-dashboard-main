import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { OrderItem } from '@/types/order';
import { Plus, Minus, Trash2, ShoppingCart, ArrowLeft } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

export interface OrderItemEditorProps {
  items: OrderItem[];
  open: boolean;
  onClose: () => void;
  onSave: (items: OrderItem[], newTotal: number) => void;
  isLoading?: boolean;
  availableProducts?: Array<{ product_id: string; name: string; price: number }>;
  deliveryMethod?: string;
  orderType?: 'normal' | 'reship' | 'legacy_import';
  adjustmentCents?: number;
  /** true 時以內嵌面板呈現（供 OrderDetail 單層抽屜切換，避免雙層巢狀 Dialog） */
  inline?: boolean;
}

const FREE_SHIPPING_THRESHOLD = 350;
const SHIPPING_FEE = 100;

/**
 * 訂單商品編輯組件（支援獨立 Dialog 與 OrderDetail 內嵌切換模式）
 * 手機採用兩行卡片＋44px 步進器，並顯示商品小計與運費明細
 */
const OrderItemEditor: React.FC<OrderItemEditorProps> = ({
  items,
  open,
  onClose,
  onSave,
  isLoading = false,
  availableProducts = [],
  deliveryMethod = '宅配到府',
  orderType = 'normal',
  adjustmentCents = 0,
  inline = false,
}) => {
  const [editedItems, setEditedItems] = useState<OrderItem[]>([]);
  const [newProductName, setNewProductName] = useState<string>('');
  const [quantityWarning, setQuantityWarning] = useState<string>('');
  const { toast } = useToast();

  useEffect(() => {
    if (open) {
      setEditedItems(items.map((item) => ({ ...item })));
      setNewProductName('');
      setQuantityWarning('');
    }
  }, [open, items]);

  const isReship = orderType === 'reship';
  const isFreeShippingMethod = isReship || ['門市取貨', '來店自取'].includes(deliveryMethod);
  const subtotal = isReship ? 0 : editedItems.reduce((total, item) => total + item.subtotal, 0);
  const shippingFee =
    editedItems.length === 0 || isFreeShippingMethod || subtotal >= FREE_SHIPPING_THRESHOLD
      ? 0
      : SHIPPING_FEE;
  const adjustment = isReship ? 0 : Math.round((adjustmentCents || 0) / 100);
  const currentTotal = isReship ? 0 : Math.max(0, subtotal + shippingFee + adjustment);

  const updateQuantity = (index: number, newQuantity: number) => {
    if (!Number.isInteger(newQuantity) || newQuantity < 1 || newQuantity > 100) {
      setQuantityWarning('單一品項數量須介於 1 至 100 之間');
      return;
    }

    setQuantityWarning('');
    setEditedItems((prev) =>
      prev.map((item, i) =>
        i === index
          ? { ...item, quantity: newQuantity, subtotal: item.price * newQuantity }
          : item
      )
    );
  };

  const removeItem = (index: number) => {
    const removed = editedItems[index];
    setEditedItems((prev) => prev.filter((_, i) => i !== index));
    setQuantityWarning('');
    toast({
      title: '商品已移除',
      description: removed ? `已從訂單移除「${removed.product}」` : '商品項目已從訂單中移除',
    });
  };

  const addProduct = () => {
    if (!newProductName) {
      toast({
        title: '請選擇商品',
        description: '請先選擇要新增的商品',
        variant: 'destructive',
      });
      return;
    }

    const product = availableProducts.find((p) => p.name === newProductName);
    if (!product) {
      toast({
        title: '商品不存在',
        description: '選擇的商品不在可用清單中',
        variant: 'destructive',
      });
      return;
    }

    const existingIndex = editedItems.findIndex((item) => item.product === product.name);
    if (existingIndex >= 0) {
      updateQuantity(existingIndex, editedItems[existingIndex].quantity + 1);
      toast({
        title: '商品數量已增加',
        description: `${product.name} 數量已增加 1`,
      });
    } else {
      const newItem: OrderItem = {
        product_id: product.product_id,
        product: product.name,
        price: product.price,
        quantity: 1,
        subtotal: product.price,
      };
      setEditedItems((prev) => [...prev, newItem]);
      toast({
        title: '商品已新增',
        description: `${product.name} 已新增到訂單中`,
      });
    }

    setNewProductName('');
  };

  const handleSave = () => {
    if (editedItems.length === 0) {
      toast({
        title: '訂單不能為空',
        description: '訂單至少需要包含一個商品項目',
        variant: 'destructive',
      });
      return;
    }
    onSave(editedItems, currentTotal);
  };

  const handleCancel = () => {
    setEditedItems(items.map((item) => ({ ...item })));
    setNewProductName('');
    setQuantityWarning('');
    onClose();
  };

  const editorBody = (
    <div className="space-y-5">
      {/* 現有商品清單 */}
      <div>
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground">訂單商品（{editedItems.length} 項）</h3>
          {quantityWarning && (
            <span role="alert" className="text-xs font-medium text-destructive">
              {quantityWarning}
            </span>
          )}
        </div>

        {editedItems.length === 0 ? (
          <div className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
            目前沒有商品項目，請從下方新增商品
          </div>
        ) : (
          <div className="space-y-2.5">
            {editedItems.map((item, index) => (
              <div
                key={`${item.product_id || item.product}-${index}`}
                className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3 sm:flex-row sm:items-center"
              >
                {/* 上行（手機）／左側（桌機）：品名＋單價＋手機右上刪除鍵 */}
                <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="break-words font-medium text-foreground">{item.product}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                      單價 NT$ {item.price}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-11 w-11 shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive sm:hidden"
                    onClick={() => removeItem(index)}
                    aria-label={`移除 ${item.product}`}
                    disabled={isLoading}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>

                {/* 下行（手機）／右側（桌機）：44px 步進器＋小計＋桌機刪除鍵 */}
                <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-2.5 sm:border-0 sm:pt-0">
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-11 w-11 shrink-0 sm:h-9 sm:w-9"
                      onClick={() => updateQuantity(index, item.quantity - 1)}
                      disabled={item.quantity <= 1 || isLoading}
                      aria-label={`減少 ${item.product} 數量`}
                    >
                      <Minus className="h-4 w-4" />
                    </Button>

                    <Input
                      type="number"
                      inputMode="numeric"
                      value={item.quantity}
                      onChange={(e) => {
                        const parsed = parseInt(e.target.value, 10);
                        if (Number.isNaN(parsed)) {
                          setQuantityWarning('請輸入 1 至 100 的整數數量');
                          return;
                        }
                        updateQuantity(index, parsed);
                      }}
                      className="h-11 w-16 text-center text-base tabular-nums sm:h-9 sm:text-sm"
                      min={1}
                      max={100}
                      aria-label={`${item.product} 數量`}
                      disabled={isLoading}
                    />

                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-11 w-11 shrink-0 sm:h-9 sm:w-9"
                      onClick={() => updateQuantity(index, item.quantity + 1)}
                      disabled={item.quantity >= 100 || isLoading}
                      aria-label={`增加 ${item.product} 數量`}
                    >
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="min-w-[4.5rem] text-right font-semibold text-foreground tabular-nums">
                      NT$ {item.subtotal}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="hidden h-9 w-9 shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive sm:inline-flex"
                      onClick={() => removeItem(index)}
                      aria-label={`移除 ${item.product}`}
                      disabled={isLoading}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 新增商品區域 */}
      <div className="border-t pt-4">
        <h3 className="mb-2.5 text-sm font-semibold text-foreground">新增商品</h3>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Select value={newProductName} onValueChange={setNewProductName} disabled={isLoading}>
            <SelectTrigger className="h-11 flex-1 text-base sm:h-10 sm:text-sm" aria-label="選擇要新增的商品">
              <SelectValue placeholder="選擇要新增的商品" />
            </SelectTrigger>
            <SelectContent>
              {availableProducts.map((product) => (
                <SelectItem key={product.name} value={product.name}>
                  {product.name} · NT$ {product.price}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            type="button"
            onClick={addProduct}
            disabled={!newProductName || isLoading}
            className="h-11 w-full shrink-0 sm:h-10 sm:w-auto"
          >
            <Plus className="mr-1.5 h-4 w-4" />
            加入清單
          </Button>
        </div>
      </div>

      {/* 小計、運費與總金額明細 */}
      <div className="space-y-1.5 rounded-lg border bg-muted/30 p-3 text-sm">
        <div className="flex items-center justify-between text-muted-foreground">
          <span>商品小計</span>
          <span className="tabular-nums">NT$ {subtotal}</span>
        </div>
        <div className="flex items-center justify-between text-muted-foreground">
          <span>
            運費（{isReship ? '零元補寄單免運' : isFreeShippingMethod ? `${deliveryMethod}免運` : `滿 NT$ ${FREE_SHIPPING_THRESHOLD} 免運`}）
          </span>
          <span className="tabular-nums">{shippingFee === 0 ? '免運' : `NT$ ${shippingFee}`}</span>
        </div>
        {adjustment !== 0 && (
          <div className="flex items-center justify-between text-muted-foreground">
            <span>人工調價</span>
            <span className="tabular-nums">{adjustment > 0 ? `+NT$ ${adjustment}` : `-NT$ ${Math.abs(adjustment)}`}</span>
          </div>
        )}
        <div className="flex items-center justify-between border-t pt-2 text-base font-bold text-foreground">
          <span>訂單總金額</span>
          <span className="tabular-nums">NT$ {currentTotal}</span>
        </div>
      </div>
    </div>
  );

  if (inline) {
    if (!open) return null;
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 flex items-center gap-2 border-b px-4 py-3 sm:px-6">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-11 -ml-2 px-2.5"
            onClick={handleCancel}
            disabled={isLoading}
          >
            <ArrowLeft className="mr-1 h-4 w-4" />
            返回詳情
          </Button>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-semibold text-foreground">編輯訂單商品</h2>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
          {editorBody}
        </div>

        <div className="shrink-0 flex gap-2 border-t bg-background px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:justify-end sm:px-6">
          <Button
            type="button"
            variant="outline"
            className="h-11 flex-1 sm:h-10 sm:flex-none"
            onClick={handleCancel}
            disabled={isLoading}
          >
            取消
          </Button>
          <Button
            type="button"
            className="h-11 flex-1 sm:h-10 sm:flex-none"
            onClick={handleSave}
            disabled={isLoading || editedItems.length === 0}
          >
            {isLoading ? '儲存中...' : '儲存變更'}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) handleCancel(); }}>
      <DialogContent className="max-h-[90dvh] flex flex-col gap-0 p-0 sm:max-w-[680px]">
        <DialogHeader className="shrink-0 border-b px-4 py-4 pr-14 text-left sm:px-6">
          <DialogTitle className="flex items-center gap-2">
            <ShoppingCart className="h-5 w-5" />
            編輯訂單商品
          </DialogTitle>
          <DialogDescription>
            調整商品數量、新增或刪除商品項目，系統會自動重新計算運費與總金額
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
          {editorBody}
        </div>

        <DialogFooter className="shrink-0 flex-row gap-2 border-t px-4 py-3 sm:justify-end sm:px-6">
          <Button
            type="button"
            variant="outline"
            className="h-11 flex-1 sm:h-10 sm:flex-none"
            onClick={handleCancel}
            disabled={isLoading}
          >
            取消
          </Button>
          <Button
            type="button"
            className="h-11 flex-1 sm:h-10 sm:flex-none"
            onClick={handleSave}
            disabled={isLoading || editedItems.length === 0}
          >
            {isLoading ? '儲存中...' : '儲存變更'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default OrderItemEditor;
