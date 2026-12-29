import React, { useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import StatusBadge from './StatusBadge';
import PaymentStatusBadge from './PaymentStatusBadge';
import { ChevronDown, Loader2, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Order, OrderStatus, PaymentStatus } from '@/types/order';
import { getQuickEditPolicy } from '@/utils/orderWideTable';

const ORDER_STATUS_OPTIONS: readonly OrderStatus[] = ['訂單確認中', '已抄單', '已出貨', '取消訂單'];
const PAYMENT_STATUS_OPTIONS: readonly Exclude<PaymentStatus, ''>[] = ['未收費', '已收費', '待轉帳', '未全款', '特殊'];

interface UnresolvedRecoveryProps {
  order: Order;
  isRetrying: boolean;
  batchLoading: boolean;
  canRetry: boolean;
  onRetry: (order: Order) => void;
}

export const UnresolvedRecoveryControls: React.FC<UnresolvedRecoveryProps> = ({
  order,
  isRetrying,
  batchLoading,
  canRetry,
  onRetry,
}) => (
  <div className="mt-1 space-y-1">
    <Badge
      variant="outline"
      className="h-4 border-amber-500 bg-amber-50 px-1 text-[10px] text-amber-900 dark:border-amber-700 dark:bg-amber-950/80 dark:text-amber-200"
    >
      結果待確認
    </Badge>
    {canRetry ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={batchLoading || isRetrying}
        aria-busy={isRetrying}
        aria-label={`重新確認訂單 ${order.orderNumber} 更新結果`}
        className="block h-6 gap-1 border-amber-500 px-1.5 text-[11px]"
        onClick={() => onRetry(order)}
      >
        <span className="inline-flex items-center gap-1">
          {isRetrying ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
          重新確認結果
        </span>
      </Button>
    ) : (
      <span className="block text-[10px] text-amber-800 dark:text-amber-300">
        請回原入口重試或至對帳頁核對
      </span>
    )}
  </div>
);

interface OrderWideStatusCellProps {
  order: Order;
  isRowUpdating: boolean;
  isFieldUpdating: boolean;
  batchLoading: boolean;
  unresolved: boolean;
  canRetryUnresolved: boolean;
  onStatusChange: (order: Order, nextStatus: OrderStatus, onCancelConfirm?: () => void) => void;
  onRetryUnresolved: (order: Order) => void;
}

export const OrderWideStatusCell: React.FC<OrderWideStatusCellProps> = ({
  order,
  isRowUpdating,
  isFieldUpdating,
  batchLoading,
  unresolved,
  canRetryUnresolved,
  onStatusChange,
  onRetryUnresolved,
}) => {
  const [selectMounted, setSelectMounted] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const policy = getQuickEditPolicy(order, unresolved);
  const disabled = batchLoading || isRowUpdating || !policy.canEditStatus;

  const restoreFocus = () => requestAnimationFrame(() => triggerRef.current?.focus());

  if (unresolved) {
    return (
      <div>
        <StatusBadge status={order.status} />
        <UnresolvedRecoveryControls
          order={order}
          isRetrying={isRowUpdating}
          batchLoading={batchLoading}
          canRetry={canRetryUnresolved}
          onRetry={onRetryUnresolved}
        />
      </div>
    );
  }

  if (!policy.canEditStatus) {
    return (
      <span title={policy.statusReason} className="inline-flex items-center">
        <StatusBadge status={order.status} />
      </span>
    );
  }

  if (selectMounted && !disabled) {
    return (
      <Select
        defaultOpen
        value={order.status}
        onOpenChange={(open) => {
          if (!open) {
            setSelectMounted(false);
            restoreFocus();
          }
        }}
        onValueChange={(value) => {
          setSelectMounted(false);
          onStatusChange(order, value as OrderStatus, restoreFocus);
          restoreFocus();
        }}
      >
        <SelectTrigger
          aria-label={`變更訂單 ${order.orderNumber} 狀態`}
          className="h-7 min-w-[104px] bg-background px-2 text-xs"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {ORDER_STATUS_OPTIONS.map((opt) => (
            <SelectItem key={opt} value={opt} className="text-xs">
              {opt}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  return (
    <button
      ref={triggerRef}
      type="button"
      aria-label={`變更訂單 ${order.orderNumber} 狀態，目前為 ${order.status}`}
      aria-disabled={disabled}
      aria-busy={isFieldUpdating}
      onClick={() => {
        if (!disabled) setSelectMounted(true);
      }}
      className={cn(
        'inline-flex items-center gap-1 rounded-full pr-1 transition-opacity focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
        disabled ? 'cursor-not-allowed opacity-60' : 'hover:opacity-85'
      )}
    >
      <StatusBadge status={order.status} />
      {isFieldUpdating ? (
        <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
      ) : (
        <ChevronDown className="h-3 w-3 text-muted-foreground" />
      )}
    </button>
  );
};

interface OrderWidePaymentCellProps {
  order: Order;
  isRowUpdating: boolean;
  isFieldUpdating: boolean;
  batchLoading: boolean;
  unresolved: boolean;
  canRetryUnresolved: boolean;
  showUnresolvedRecovery?: boolean;
  onPaymentChange: (order: Order, nextPayment: Exclude<PaymentStatus, ''>) => void;
  onRetryUnresolved: (order: Order) => void;
}

export const OrderWidePaymentCell: React.FC<OrderWidePaymentCellProps> = ({
  order,
  isRowUpdating,
  isFieldUpdating,
  batchLoading,
  unresolved,
  canRetryUnresolved,
  showUnresolvedRecovery = false,
  onPaymentChange,
  onRetryUnresolved,
}) => {
  const [selectMounted, setSelectMounted] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const policy = getQuickEditPolicy(order, unresolved);
  const disabled = batchLoading || isRowUpdating || !policy.canEditPayment;

  const restoreFocus = () => requestAnimationFrame(() => triggerRef.current?.focus());

  if (unresolved && showUnresolvedRecovery) {
    return (
      <div>
        <PaymentStatusBadge status={order.paymentStatus} />
        <UnresolvedRecoveryControls
          order={order}
          isRetrying={isRowUpdating}
          batchLoading={batchLoading}
          canRetry={canRetryUnresolved}
          onRetry={onRetryUnresolved}
        />
      </div>
    );
  }

  if (!policy.canEditPayment) {
    return (
      <span title={policy.paymentReason} className="inline-flex items-center">
        <PaymentStatusBadge status={order.paymentStatus} />
      </span>
    );
  }

  if (selectMounted && !disabled) {
    return (
      <Select
        defaultOpen
        value={order.paymentStatus || undefined}
        onOpenChange={(open) => {
          if (!open) {
            setSelectMounted(false);
            restoreFocus();
          }
        }}
        onValueChange={(value) => {
          setSelectMounted(false);
          onPaymentChange(order, value as Exclude<PaymentStatus, ''>);
          restoreFocus();
        }}
      >
        <SelectTrigger
          aria-label={`變更訂單 ${order.orderNumber} 款項狀態`}
          className="h-7 min-w-[88px] bg-background px-2 text-xs"
        >
          <SelectValue placeholder="選擇款項" />
        </SelectTrigger>
        <SelectContent>
          {PAYMENT_STATUS_OPTIONS.map((opt) => (
            <SelectItem key={opt} value={opt} className="text-xs">
              {opt}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  return (
    <button
      ref={triggerRef}
      type="button"
      aria-label={`變更訂單 ${order.orderNumber} 款項狀態，目前為 ${order.paymentStatus || '未設定'}`}
      aria-disabled={disabled}
      aria-busy={isFieldUpdating}
      onClick={() => {
        if (!disabled) setSelectMounted(true);
      }}
      className={cn(
        'inline-flex items-center gap-1 rounded-md pr-1 transition-opacity focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
        disabled ? 'cursor-not-allowed opacity-60' : 'hover:opacity-85'
      )}
    >
      <PaymentStatusBadge status={order.paymentStatus} />
      {isFieldUpdating ? (
        <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
      ) : (
        <ChevronDown className="h-3 w-3 text-muted-foreground" />
      )}
    </button>
  );
};
