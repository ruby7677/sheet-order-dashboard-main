import React from 'react';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { useIsMobile } from '@/hooks/use-mobile';
import { canonicalizePhone } from '@/services/orderService';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { CustomerWithStats } from '../types/customer';
import { formatOrderDate, formatPurchasedItems } from '../services/customerService';
import { Phone, MapPin, Package, CreditCard } from 'lucide-react';
import D1CustomerDetailPanel from './D1CustomerDetailPanel';

interface CustomerDetailProps {
  customer: CustomerWithStats | null;
  open: boolean;
  onClose: () => void;
  onCreateOrder?: (customer: CustomerWithStats) => void;
  onCustomerUpdated?: () => void;
}

const CustomerDetail: React.FC<CustomerDetailProps> = ({
  customer,
  open,
  onClose,
  onCreateOrder,
  onCustomerUpdated,
}) => {
  const mobile = useIsMobile();
  if (!customer) {return null;}

  const isD1LinkedCustomer = Boolean(customer.isD1 && customer.normalizedPhone !== null);
  const phone = customer.normalizedPhone === null ? null : canonicalizePhone(customer.normalizedPhone ?? customer.phone);
  const content = (
      <>
        <DialogHeader className="pr-10 [overflow-wrap:anywhere]">
          <DialogTitle className="text-xl font-bold">{customer.name} 的客戶資料</DialogTitle>
          <DialogDescription>
            {isD1LinkedCustomer ? 'D1 客戶檔案、拆分消費統計、常用地址與歷史訂單' : '客戶詳細資訊和訂單歷史'}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain pb-6 pr-1 pt-2 [overflow-wrap:anywhere]">
          {isD1LinkedCustomer ? (
            <D1CustomerDetailPanel customerId={customer.id} onUpdated={onCustomerUpdated} />
          ) : (
          <>
          {/* 客戶基本資訊 */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="flex items-center space-x-2">
              <Phone className="h-4 w-4 text-muted-foreground" />
              <span className="font-medium">電話：</span>
              {phone ? (
                <a href={`tel:${phone}`} className="inline-flex min-h-11 items-center font-medium text-primary underline">
                  {customer.phone}
                </a>
              ) : <span>{customer.phone}</span>}
              {!phone && <span className="text-xs text-amber-700 dark:text-amber-300">格式待核對</span>}
            </div>
            <div className="flex items-center space-x-2">
              <MapPin className="h-4 w-4 text-muted-foreground" />
              <span className="font-medium">地區：</span>
              <span>{customer.region}</span>
            </div>
            <div className="flex items-start space-x-2 col-span-1 md:col-span-2">
              <MapPin className="h-4 w-4 text-muted-foreground mt-1" />
              <span className="font-medium">地址：</span>
              <span className="flex-1">{customer.address}</span>
            </div>
            <div className="flex items-center space-x-2">
              <Package className="h-4 w-4 text-muted-foreground" />
              <span className="font-medium">購買次數：</span>
              <span>{customer.purchaseCount} 次</span>
            </div>
            <div className="flex items-center space-x-2">
              <CreditCard className="h-4 w-4 text-muted-foreground" />
              <span className="font-medium">取貨方式：</span>
              <span>{customer.deliveryMethod}</span>
            </div>
            <div className="flex items-start space-x-2 col-span-1 md:col-span-2">
              <Package className="h-4 w-4 text-muted-foreground mt-1" />
              <span className="font-medium">購買商品：</span>
              <span className="flex-1">{formatPurchasedItems(customer)}</span>
            </div>
          </div>

          <Separator />

          {/* 購買歷史：客戶名單工作表的原始紀錄，新到舊 */}
          <section aria-labelledby="customer-history-title" className="space-y-3">
            <h3 id="customer-history-title" className="text-lg font-semibold">購買歷史</h3>
            {customer.sourceRecords?.length ? (
              customer.sourceRecords.map((record) => (
                <article key={record.rowId} className="space-y-1 rounded-lg border bg-muted/[0.2] p-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium">{formatOrderDate(record.orderTime) || '日期不明'}</span>
                    {record.deliveryMethod && <span className="text-muted-foreground">{record.deliveryMethod}</span>}
                  </div>
                  {record.items && <p>品項：{record.items}</p>}
                  {record.name && record.name !== customer.name && <p className="text-muted-foreground">當次姓名：{record.name}</p>}
                  {record.phone && record.phone !== customer.phone && <p className="text-muted-foreground">當次電話：{record.phone}</p>}
                  {record.address && record.address !== customer.address && <p className="text-muted-foreground">當次地址：{record.address}</p>}
                </article>
              ))
            ) : (
              <p className="py-4 text-center text-muted-foreground">無購買紀錄</p>
            )}
          </section>
          </>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" className="min-h-11" onClick={onClose}>關閉</Button>
          {onCreateOrder && (
            <Button className="min-h-11" onClick={() => onCreateOrder(customer)}>以此客戶開手抄單</Button>
          )}
        </DialogFooter>
      </>
  );

  const onOpenChange = (isOpen: boolean) => { if (!isOpen) onClose(); };
  return mobile ? (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="flex max-h-[92dvh] flex-col rounded-t-xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {content}
      </SheetContent>
    </Sheet>
  ) : (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-3xl flex-col">{content}</DialogContent>
    </Dialog>
  );
};

export default CustomerDetail;
