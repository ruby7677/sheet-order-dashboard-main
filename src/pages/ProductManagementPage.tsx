import React, { useState, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  Plus,
  Edit,
  Trash2,
  Package,
  RefreshCw,
  Minus,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { listSettingsProducts, saveSettingsProduct, deleteSettingsProduct, updateSettingsStock } from '@/services/settingsApi';
import { ProcessImagesSection } from '@/components/ProcessImagesSection';
import { ProductFormDialog, type ProductFormModel } from '@/components/ProductFormDialog';
import { getStockStatusLabel, getStockStatusVariant, STOCK_STATUS_OPTIONS, type StockStatus } from '@/utils/stockStatusUtils';

type Product = ProductFormModel;

const ProductManagementPage: React.FC = () => {
  const { toast } = useToast();

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [readOnly, setReadOnly] = useState(true);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [formData, setFormData] = useState<Partial<Product>>({});
  const [validationError, setValidationError] = useState('');
  const [pendingDeleteProduct, setPendingDeleteProduct] = useState<Product | null>(null);

  const loadProducts = useCallback(async () => {
    try {
      setLoading(true);
      const result = await listSettingsProducts();
      setProducts(result.data);
      setRevision(result.revision);
      setReadOnly(result.readOnly);
    } catch (error) {
      console.error('載入商品失敗:', error);
      toast({
        title: '錯誤',
        description: error instanceof Error ? error.message : '載入商品資料失敗',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  const handleAdd = () => {
    setEditingProduct(null);
    setValidationError('');
    setFormData({
      product_id: '',
      name: '',
      price: 0,
      weight: 0,
      unit: '條',
      description: '',
      detailed_description: '',
      ingredients: '',
      image_url: '',
      is_vegetarian: false,
      shipping_note: '',
      sort_order: products.length + 1,
      stock_quantity: 0,
      is_active: true,
      stock_status: 'in_stock' as StockStatus,
      category: '蘿蔔糕',
    });
    setIsModalOpen(true);
  };

  const handleEdit = (product: Product) => {
    setEditingProduct(product);
    setValidationError('');
    setFormData({ ...product });
    setIsModalOpen(true);
  };

  const writeError = (error: unknown) =>
    toast({
      title: '操作失敗',
      description: error instanceof Error ? error.message : '請重新載入後再試',
      variant: 'destructive',
    });

  const handleSave = async () => {
    if (readOnly || saving) return;
    const productId = (editingProduct?.product_id || formData.product_id || '').trim();
    const productName = (formData.name || '').trim();
    if (!productId || !productName) {
      setValidationError('請填寫商品 ID 與商品名稱');
      return;
    }
    if (typeof formData.price !== 'number' || Number.isNaN(formData.price) || formData.price < 0) {
      setValidationError('商品價格不可為負數');
      return;
    }

    setValidationError('');
    setSaving(true);
    try {
      await saveSettingsProduct(
        { ...formData, product_id: productId, name: productName },
        revision,
        !editingProduct
      );
      setIsModalOpen(false);
      await loadProducts();
      toast({ title: '商品已儲存', description: '前台與下單驗證會讀取同一份設定。' });
    } catch (error) {
      writeError(error);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteProduct || readOnly || saving) return;
    setSaving(true);
    try {
      await deleteSettingsProduct(pendingDeleteProduct.id, revision);
      setPendingDeleteProduct(null);
      setIsModalOpen(false);
      await loadProducts();
      toast({ title: '商品已下架', description: `已下架「${pendingDeleteProduct.name}」` });
    } catch (error) {
      writeError(error);
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStockUpdate = async (product: Product, status: StockStatus, quantity?: number) => {
    if (readOnly || saving) return;
    const nextQty = Math.max(0, quantity ?? product.stock_quantity);
    setSaving(true);
    try {
      await updateSettingsStock(product.id, status, nextQty, revision);
      await loadProducts();
      toast({
        title: '庫存已更新',
        description: `${product.name}：${getStockStatusLabel(status)}（數量 ${nextQty}）`,
      });
    } catch (error) {
      writeError(error);
    } finally {
      setSaving(false);
    }
  };

  const renderStockStatusBadge = (status: string) => {
    const label = getStockStatusLabel(status);
    const variant = getStockStatusVariant(status);
    return <Badge variant={variant}>{label}</Badge>;
  };

  const renderStockStatusSelect = (product: Product, mobile = false) => (
    <Select
      disabled={readOnly || saving}
      value={product.stock_status}
      onValueChange={(value: StockStatus) => void handleQuickStockUpdate(product, value)}
    >
      <SelectTrigger
        className={mobile ? 'h-11 w-full text-base' : 'h-9 w-32'}
        aria-label={`${product.name} 庫存狀態`}
      >
        <SelectValue>{renderStockStatusBadge(product.stock_status)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {STOCK_STATUS_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            <Badge variant={getStockStatusVariant(option.value)}>{option.label}</Badge>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div className="bg-background text-foreground">
      <div className="mx-auto w-full max-w-7xl py-1 sm:py-2">
        {/* 標題與操作按鈕 */}
        <div className="mb-4 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-bold text-foreground sm:text-2xl">
              <Package className="h-5 w-5 sm:h-6 sm:w-6" />
              商品管理
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">管理商品資料、價格與即時庫存狀態</p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="h-11 flex-1 sm:h-10 sm:flex-none"
              onClick={() => void loadProducts()}
              disabled={loading}
              aria-label="重新載入"
            >
              <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              重新載入
            </Button>
            <Button className="h-11 flex-1 sm:h-10 sm:flex-none" onClick={handleAdd} aria-label="新增商品">
              <Plus className="mr-2 h-4 w-4" />
              新增商品
            </Button>
          </div>
        </div>

        <Alert className="mb-4">
          <AlertDescription>
            {readOnly
              ? '前後台資料來源尚未完成切換，暫停儲存。'
              : '商品、價格與庫存與前台共用；若其他管理員或訂單已更新庫存，請重新載入後再修改。'}
          </AlertDescription>
        </Alert>

        {loading ? (
          <Card>
            <CardContent className="p-8 text-center">
              <div className="mx-auto h-8 w-8 animate-spin rounded-full border-b-2 border-primary" />
              <p className="mt-2 text-sm text-muted-foreground">載入商品中...</p>
            </CardContent>
          </Card>
        ) : products.length === 0 ? (
          <Card>
            <CardContent className="p-8 text-center">
              <Package className="mx-auto mb-3 h-12 w-12 text-muted-foreground/60" />
              <p className="text-muted-foreground">尚無商品資料</p>
              <Button className="mt-4 h-11" onClick={handleAdd}>
                <Plus className="mr-2 h-4 w-4" />
                新增第一個商品
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
            {/* <1024px 行動與平板卡片視圖：無橫滑、44px 直調庫存、下架收進編輯危險區防誤觸 */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:hidden" aria-label="商品清單（行動卡片）">
              {products.map((product) => (
                <Card key={product.id} className="shadow-sm">
                  <CardContent className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs text-muted-foreground">#{product.sort_order}</span>
                          <span className="truncate font-mono text-xs text-muted-foreground">{product.product_id}</span>
                          {product.is_active ? (
                            <Badge className="bg-green-100 text-green-800 dark:bg-emerald-950/70 dark:text-emerald-200">啟用</Badge>
                          ) : (
                            <Badge variant="secondary">停用</Badge>
                          )}
                        </div>
                        <h2 className="mt-1 break-words text-base font-semibold text-foreground">
                          {product.name}
                        </h2>
                        <div className="mt-0.5 flex items-center gap-2 text-sm text-muted-foreground">
                          <span className="font-semibold text-foreground tabular-nums">
                            NT$ {product.price}
                          </span>
                          <span>／{product.unit}</span>
                          <span>· {product.category}</span>
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-11 shrink-0 px-3"
                        onClick={() => handleEdit(product)}
                        aria-label={`編輯 ${product.name}`}
                      >
                        <Edit className="mr-1.5 h-4 w-4" />
                        編輯
                      </Button>
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 border-t pt-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <span className="text-xs font-medium text-muted-foreground">庫存狀態</span>
                        {renderStockStatusSelect(product, true)}
                      </div>

                      <div className="space-y-1">
                        <span className="text-xs font-medium text-muted-foreground">即時庫存數量</span>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-11 w-11 shrink-0"
                            disabled={readOnly || saving || product.stock_quantity <= 0}
                            onClick={() =>
                              void handleQuickStockUpdate(product, product.stock_status, product.stock_quantity - 1)
                            }
                            aria-label={`減少 ${product.name} 庫存`}
                          >
                            <Minus className="h-4 w-4" />
                          </Button>
                          <div className="flex h-11 flex-1 items-center justify-center rounded-md border bg-muted/30 text-base font-semibold tabular-nums">
                            {product.stock_quantity}
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-11 w-11 shrink-0"
                            disabled={readOnly || saving}
                            onClick={() =>
                              void handleQuickStockUpdate(product, product.stock_status, product.stock_quantity + 1)
                            }
                            aria-label={`增加 ${product.name} 庫存`}
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* >=1024px 桌面寬表視圖 */}
            <Card className="hidden shadow-sm lg:block">
              <CardContent className="p-4">
                <div className="overflow-x-auto">
                  <Table className="min-w-[960px]">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-16 whitespace-nowrap">排序</TableHead>
                        <TableHead className="w-32 whitespace-nowrap">商品ID</TableHead>
                        <TableHead className="sticky left-0 z-10 bg-card whitespace-nowrap">商品名稱</TableHead>
                        <TableHead className="w-28 whitespace-nowrap">價格</TableHead>
                        <TableHead className="w-16 whitespace-nowrap">單位</TableHead>
                        <TableHead className="w-40 whitespace-nowrap">庫存狀態</TableHead>
                        <TableHead className="w-24 whitespace-nowrap">庫存數量</TableHead>
                        <TableHead className="w-24 whitespace-nowrap">分類</TableHead>
                        <TableHead className="w-20 whitespace-nowrap">狀態</TableHead>
                        <TableHead className="w-24 whitespace-nowrap">操作</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {products.map((product) => (
                        <TableRow key={product.id}>
                          <TableCell className="whitespace-nowrap tabular-nums">{product.sort_order}</TableCell>
                          <TableCell className="whitespace-nowrap font-mono text-sm">{product.product_id}</TableCell>
                          <TableCell className="sticky left-0 z-10 bg-card font-medium whitespace-nowrap">
                            {product.name}
                          </TableCell>
                          <TableCell className="whitespace-nowrap tabular-nums">NT$ {product.price}</TableCell>
                          <TableCell>{product.unit}</TableCell>
                          <TableCell>{renderStockStatusSelect(product)}</TableCell>
                          <TableCell className="whitespace-nowrap tabular-nums">{product.stock_quantity}</TableCell>
                          <TableCell className="whitespace-nowrap">{product.category}</TableCell>
                          <TableCell>
                            {product.is_active ? (
                              <Badge className="bg-green-100 text-green-800 dark:bg-emerald-950/70 dark:text-emerald-200">啟用</Badge>
                            ) : (
                              <Badge variant="secondary">停用</Badge>
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-9 w-9"
                                onClick={() => handleEdit(product)}
                                aria-label={`編輯 ${product.name}`}
                              >
                                <Edit className="h-4 w-4" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-9 w-9 text-destructive hover:bg-destructive/10 hover:text-destructive"
                                onClick={() => setPendingDeleteProduct(product)}
                                disabled={readOnly || saving}
                                aria-label={`下架 ${product.name}`}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          </>
        )}

        <div className="mt-6">
          <ProcessImagesSection />
        </div>
      </div>

      <ProductFormDialog
        open={isModalOpen}
        onOpenChange={setIsModalOpen}
        editingProduct={editingProduct}
        formData={formData}
        onFormDataChange={setFormData}
        onSave={() => void handleSave()}
        onRequestDelete={(product) => setPendingDeleteProduct(product)}
        readOnly={readOnly}
        saving={saving}
        validationError={validationError}
      />

      {/* 商品下架二次確認對話框 */}
      <AlertDialog
        open={Boolean(pendingDeleteProduct)}
        onOpenChange={(open) => {
          if (!open && !saving) setPendingDeleteProduct(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>確認下架商品？</AlertDialogTitle>
            <AlertDialogDescription>
              即將下架「{pendingDeleteProduct?.name}」（{pendingDeleteProduct?.product_id}）。
              下架後前台訂購頁會立即停止顯示此商品，既有歷史訂單不受影響。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 sm:h-10" disabled={saving}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              className="h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90 sm:h-10"
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmDelete();
              }}
              disabled={saving}
            >
              {saving ? '下架中...' : '確認下架'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default ProductManagementPage;
