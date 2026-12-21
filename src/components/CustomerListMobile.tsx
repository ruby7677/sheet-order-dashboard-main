import React from 'react';
import { Phone, Users } from 'lucide-react';
import { CustomerWithStats } from '@/types/customer';
import { formatOrderDate, formatPurchasedItems } from '@/services/customerService';

export interface CustomerListMobileProps {
  allCustomers: CustomerWithStats[];
  loading: boolean;
  error?: string;
  onCustomerClick: (customer: CustomerWithStats) => void;
}

/**
 * 行動版客戶卡片清單（流式渲染本頁 20 筆免裁切、支援 tel: 撥號與鍵盤 Enter/Space 開啟）
 */
const CustomerListMobile: React.FC<CustomerListMobileProps> = ({
  allCustomers,
  loading,
  error = '',
  onCustomerClick,
}) => {
  if (loading) {
    return (
      <div className="space-y-2.5 p-3" aria-label="載入中">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-24 animate-pulse rounded-lg border bg-muted/40" />
        ))}
        <p className="text-center text-sm text-muted-foreground">載入客戶資料中...</p>
      </div>
    );
  }

  if (allCustomers.length === 0 && error) {
    return (
      <div className="p-8 text-center text-destructive" role="alert">
        客戶資料無法載入，請重新讀取。
      </div>
    );
  }

  if (allCustomers.length === 0) {
    return (
      <div className="p-8 text-center text-muted-foreground">
        <Users className="mx-auto mb-2 h-10 w-10 text-muted-foreground/60" />
        <p>目前沒有客戶資料</p>
      </div>
    );
  }

  return (
    <div aria-label="客戶清單(行動版)" aria-busy={loading} className="space-y-2.5 p-2.5">
      {allCustomers.map((customer) => {
        const sanitizedTel = customer.phone.replace(/[^\d+]/g, '');
        return (
          <article
            key={customer.id}
            tabIndex={0}
            aria-label={`查看客戶 ${customer.name} 詳情`}
            className="cursor-pointer rounded-lg border border-border bg-card p-3 shadow-sm transition-colors hover:bg-accent/30 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => onCustomerClick(customer)}
            onKeyDown={(e) => {
              if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                onCustomerClick(customer);
              }
            }}
            style={{ touchAction: 'manipulation' }}
          >
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="truncate font-semibold text-foreground">{customer.name}</span>
              <span className="shrink-0 text-sm font-semibold text-primary tabular-nums">
                {customer.purchaseCount} 次
              </span>
            </div>

            <div className="mb-1.5 flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
              {sanitizedTel ? (
                <a
                  href={`tel:${sanitizedTel}`}
                  className="inline-flex min-h-11 items-center gap-1 font-mono text-xs text-primary underline-offset-2 hover:underline"
                >
                  <Phone className="h-3.5 w-3.5" />
                  {customer.phone}
                </a>
              ) : (
                <span className="font-mono text-xs text-muted-foreground">{customer.phone}</span>
              )}
              {customer.normalizedPhone === null && (
                <span className="text-xs text-amber-700 dark:text-amber-300">電話待核對</span>
              )}
            </div>

            <div className="mb-1.5 truncate text-xs text-muted-foreground">
              {formatOrderDate(customer.orderTime) && `${formatOrderDate(customer.orderTime)} · `}
              {customer.region}
              {customer.address ? ` · ${customer.address}` : ''}
            </div>

            <div className="line-clamp-2 text-sm text-foreground">
              {formatPurchasedItems(customer) || '尚未購買'}
            </div>
          </article>
        );
      })}
    </div>
  );
};

export default CustomerListMobile;
