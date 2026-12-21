import React from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface StatCardProps {
  title: string;
  value: number | string;
  className?: string;
  compact?: boolean;
  /** 標題前的小型語意圓點（取代高噪點彩虹漸層背景） */
  dotClassName?: string;
  /** 數值強調文字色 */
  valueClassName?: string;
}

const StatCard: React.FC<StatCardProps> = ({
  title,
  value,
  className,
  compact = false,
  dotClassName,
  valueClassName,
}) => {
  return (
    <Card
      className={cn(
        'w-full border border-border bg-card shadow-xs transition-colors',
        compact ? 'min-h-[60px]' : 'min-h-[80px]',
        className
      )}
    >
      <CardContent className={cn('flex flex-col items-start', compact ? 'p-2.5 sm:p-3' : 'p-3 sm:p-4')}>
        <div
          className={cn(
            'flex items-center gap-1.5 font-medium text-muted-foreground',
            compact ? 'mb-1 text-xs' : 'mb-1.5 text-xs sm:text-sm'
          )}
        >
          {dotClassName && (
            <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-full', dotClassName)} />
          )}
          <span className="break-words leading-snug">{title}</span>
        </div>
        <div
          className={cn(
            'font-bold text-foreground tabular-nums',
            compact ? 'text-lg sm:text-xl' : 'text-xl sm:text-2xl lg:text-3xl',
            valueClassName
          )}
        >
          {value}
        </div>
      </CardContent>
    </Card>
  );
};

export default StatCard;
