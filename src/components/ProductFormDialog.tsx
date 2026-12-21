import React from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { Save, Trash2, X } from 'lucide-react';
import { ProductImageField } from '@/components/ProductImageField';
import { STOCK_STATUS_OPTIONS, type StockStatus } from '@/utils/stockStatusUtils';

export interface ProductFormModel {
  id: string;
  product_id: string;
  name: string;
  price: number;
  weight?: string | number;
  unit: string;
  description?: string;
  detailed_description?: string;
  ingredients?: string;
  image_url?: string;
  is_vegetarian: boolean;
  shipping_note?: string;
  sort_order: number;
  stock_quantity: number;
  is_active: boolean;
  stock_status: StockStatus;
  category: string;
  created_at?: string;
  updated_at?: string;
}

interface ProductFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingProduct: ProductFormModel | null;
  formData: Partial<ProductFormModel>;
  onFormDataChange: React.Dispatch<React.SetStateAction<Partial<ProductFormModel>>>;
  onSave: () => void;
  onRequestDelete?: (product: ProductFormModel) => void;
  readOnly: boolean;
  saving: boolean;
  validationError?: string;
}

const INPUT_CLASS = 'h-11 text-base sm:h-10 sm:text-sm';

export const ProductFormDialog: React.FC<ProductFormDialogProps> = ({
  open,
  onOpenChange,
  editingProduct,
  formData,
  onFormDataChange,
  onSave,
  onRequestDelete,
  readOnly,
  saving,
  validationError,
}) => {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 border-b px-4 py-4 pr-14 text-left sm:px-6">
          <DialogTitle>{editingProduct ? `編輯商品：${editingProduct.name}` : '新增商品'}</DialogTitle>
          <DialogDescription>
            修改商品資訊、定價與庫存狀態，儲存後會同步至前台訂購頁。
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
          {validationError && (
            <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {validationError}
            </p>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="product_id">商品 ID *</Label>
              <Input
                id="product_id"
                className={INPUT_CLASS}
                disabled={Boolean(editingProduct)}
                value={formData.product_id || ''}
                onChange={(e) => onFormDataChange((prev) => ({ ...prev, product_id: e.target.value }))}
                placeholder="請輸入商品 ID"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="name">商品名稱 *</Label>
              <Input
                id="name"
                className={INPUT_CLASS}
                value={formData.name || ''}
                onChange={(e) => onFormDataChange((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="請輸入商品名稱"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="price">價格 (NT$) *</Label>
              <Input
                id="price"
                type="number"
                inputMode="numeric"
                min="0"
                className={`${INPUT_CLASS} tabular-nums`}
                value={formData.price ?? 0}
                onChange={(e) => onFormDataChange((prev) => ({ ...prev, price: Number(e.target.value) }))}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="weight">重量</Label>
              <Input
                id="weight"
                type="text"
                className={INPUT_CLASS}
                value={formData.weight ?? ''}
                onChange={(e) => onFormDataChange((prev) => ({ ...prev, weight: e.target.value }))}
                placeholder="例如: 1500"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="unit">單位</Label>
              <Select
                value={formData.unit}
                onValueChange={(value) => onFormDataChange((prev) => ({ ...prev, unit: value }))}
              >
                <SelectTrigger id="unit" className={INPUT_CLASS}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="條">條</SelectItem>
                  <SelectItem value="個">個</SelectItem>
                  <SelectItem value="盒">盒</SelectItem>
                  <SelectItem value="包">包</SelectItem>
                  <SelectItem value="份">份</SelectItem>
                  <SelectItem value="組">組</SelectItem>
                  <SelectItem value="瓶">瓶</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="stock_status">庫存狀態</Label>
              <Select
                value={formData.stock_status}
                onValueChange={(value: StockStatus) => onFormDataChange((prev) => ({ ...prev, stock_status: value }))}
              >
                <SelectTrigger id="stock_status" className={INPUT_CLASS}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STOCK_STATUS_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="stock_quantity">庫存數量</Label>
              <Input
                id="stock_quantity"
                type="number"
                inputMode="numeric"
                min="0"
                className={`${INPUT_CLASS} tabular-nums`}
                value={formData.stock_quantity ?? 0}
                onChange={(e) => onFormDataChange((prev) => ({ ...prev, stock_quantity: Number(e.target.value) }))}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="category">分類</Label>
              <Select
                value={formData.category}
                onValueChange={(value) => onFormDataChange((prev) => ({ ...prev, category: value }))}
              >
                <SelectTrigger id="category" className={INPUT_CLASS}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="蘿蔔糕">蘿蔔糕</SelectItem>
                  <SelectItem value="traditional">傳統口味</SelectItem>
                  <SelectItem value="premium">精選系列</SelectItem>
                  <SelectItem value="seasonal">季節限定</SelectItem>
                  <SelectItem value="general">一般商品</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sort_order">排序順序</Label>
              <Input
                id="sort_order"
                type="number"
                inputMode="numeric"
                min="1"
                className={`${INPUT_CLASS} tabular-nums`}
                value={formData.sort_order ?? 1}
                onChange={(e) => onFormDataChange((prev) => ({ ...prev, sort_order: Number(e.target.value) }))}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="description">商品描述</Label>
            <Textarea
              id="description"
              className="text-base sm:text-sm"
              value={formData.description || ''}
              onChange={(e) => onFormDataChange((prev) => ({ ...prev, description: e.target.value }))}
              placeholder="例如: 1條約1500克(+-5%)"
              rows={2}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="detailed_description">詳細描述</Label>
            <Textarea
              id="detailed_description"
              className="text-base sm:text-sm"
              value={formData.detailed_description || ''}
              onChange={(e) => onFormDataChange((prev) => ({ ...prev, detailed_description: e.target.value }))}
              placeholder="詳細的商品介紹..."
              rows={3}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="shipping_note">運費說明</Label>
            <Input
              id="shipping_note"
              className={INPUT_CLASS}
              value={formData.shipping_note || ''}
              onChange={(e) => onFormDataChange((prev) => ({ ...prev, shipping_note: e.target.value }))}
              placeholder="例如: 購買二條即可免運費"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ingredients">成分</Label>
            <Textarea
              id="ingredients"
              className="text-base sm:text-sm"
              value={formData.ingredients || ''}
              onChange={(e) => onFormDataChange((prev) => ({ ...prev, ingredients: e.target.value }))}
              placeholder="水,在來米,白蘿蔔"
              rows={3}
            />
          </div>

          <ProductImageField
            productId={editingProduct?.product_id || formData.product_id || ''}
            value={formData.image_url || ''}
            onChange={(url) => onFormDataChange((current) => ({ ...current, image_url: url }))}
          />

          <div className="flex flex-wrap items-center gap-6 pt-1">
            <label htmlFor="is_vegetarian" className="flex min-h-11 cursor-pointer items-center gap-2">
              <Switch
                id="is_vegetarian"
                checked={formData.is_vegetarian || false}
                onCheckedChange={(checked) => onFormDataChange((prev) => ({ ...prev, is_vegetarian: checked }))}
              />
              <span className="text-sm font-medium">素食</span>
            </label>

            <label htmlFor="is_active" className="flex min-h-11 cursor-pointer items-center gap-2">
              <Switch
                id="is_active"
                checked={formData.is_active !== false}
                onCheckedChange={(checked) => onFormDataChange((prev) => ({ ...prev, is_active: checked }))}
              />
              <span className="text-sm font-medium">啟用上架</span>
            </label>
          </div>

          {/* 編輯模式的危險區：避免手機列表滑動誤觸下架 */}
          {editingProduct && onRequestDelete && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-destructive">下架此商品</p>
                  <p className="text-xs text-muted-foreground">下架後前台將立即停止販售，操作前會再次確認。</p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 border-destructive/40 text-destructive hover:bg-destructive hover:text-destructive-foreground sm:h-9"
                  disabled={readOnly || saving}
                  onClick={() => onRequestDelete(editingProduct)}
                >
                  <Trash2 className="mr-1.5 h-4 w-4" />
                  下架商品
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className="shrink-0 flex gap-2 border-t bg-background px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:justify-end sm:px-6">
          <Button
            type="button"
            variant="outline"
            className="h-11 flex-1 sm:h-10 sm:flex-none"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            <X className="mr-1.5 h-4 w-4" />
            取消
          </Button>
          <Button
            type="button"
            className="h-11 flex-1 sm:h-10 sm:flex-none"
            onClick={onSave}
            disabled={readOnly || saving}
          >
            <Save className="mr-1.5 h-4 w-4" />
            {saving ? '儲存中...' : '儲存'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
