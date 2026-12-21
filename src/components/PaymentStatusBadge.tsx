import React from 'react';
import { cn } from '@/lib/utils';

interface PaymentStatusBadgeProps {
  status?: string;
  className?: string;
}

const statusColorMap: Record<string, string> = {
  '未收費': 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200',
  '已收費': 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-200',
  '待轉帳': 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200',
  '未全款': 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-700 dark:bg-rose-950/70 dark:text-rose-200',
  '特殊': 'border-purple-300 bg-purple-50 text-purple-800 dark:border-purple-700 dark:bg-purple-950/70 dark:text-purple-200',
  '': 'border-border bg-muted text-muted-foreground',
};

const PaymentStatusBadge: React.FC<PaymentStatusBadgeProps> = ({ status, className }) => {
  const color = statusColorMap[status || ''] || statusColorMap[''];
  return (
    <span
      className={cn(
        'inline-flex min-w-[48px] items-center justify-center whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium',
        color,
        className
      )}
    >
      {status || '-'}
    </span>
  );
};

export default PaymentStatusBadge;
