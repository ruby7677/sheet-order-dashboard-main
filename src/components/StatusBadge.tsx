import React from 'react';
import { cn } from '@/lib/utils';

import type { OrderStatusValue } from '@/types/order';

interface StatusBadgeProps {
  /** 訂單狀態：訂單確認中／已抄單／已出貨／取消訂單／歷史狀態不明 */
  status: OrderStatusValue;
  className?: string;
}

const STATUS_STYLE: Record<OrderStatusValue, { badge: string; dot: string; label?: string }> = {
  '訂單確認中': {
    badge: 'status-pending',
    dot: 'bg-[var(--color-status-pending-dot)]',
  },
  '已抄單': {
    badge: 'status-processing',
    dot: 'bg-[var(--color-status-processing-dot)]',
  },
  '已出貨': {
    badge: 'status-completed',
    dot: 'bg-[var(--color-status-completed-dot)]',
  },
  '取消訂單': {
    badge: 'status-canceled',
    dot: 'bg-[var(--color-status-canceled-dot)]',
  },
  legacy_status_unknown: {
    badge: 'bg-muted text-muted-foreground border border-border',
    dot: 'bg-muted-foreground',
    label: '歷史狀態不明',
  },
};

const StatusBadge: React.FC<StatusBadgeProps> = ({ status, className }) => {
  const style = STATUS_STYLE[status] ?? STATUS_STYLE['訂單確認中'];

  return (
    <span
      className={cn(
        'status-badge inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap align-middle',
        style.badge,
        className
      )}
    >
      <span aria-hidden="true" className={cn('h-1.5 w-1.5 shrink-0 rounded-full', style.dot)} />
      <span>{style.label ?? status}</span>
    </span>
  );
};

export default StatusBadge;
