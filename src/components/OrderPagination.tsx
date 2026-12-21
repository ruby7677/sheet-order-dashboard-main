import React from 'react';
import { Button } from '@/components/ui/button';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface OrderPaginationProps {
  currentPage: number;
  totalPages: number;
  itemsPerPage: number;
  totalItems: number;
  onPageChange: (page: number) => void;
}

const OrderPagination: React.FC<OrderPaginationProps> = ({
  currentPage,
  totalPages,
  itemsPerPage,
  totalItems,
  onPageChange,
}) => {
  const startItem = (currentPage - 1) * itemsPerPage + 1;
  const endItem = Math.min(currentPage * itemsPerPage, totalItems);

  return (
    <nav
      aria-label="分頁導覽"
      className="flex flex-col items-center justify-between gap-3 border-t border-border p-4 sm:flex-row"
    >
      <div className="order-2 text-sm text-muted-foreground tabular-nums sm:order-1">
        顯示 {startItem} 至 {endItem} 筆，共 {totalItems} 筆
      </div>
      <div className="order-1 flex flex-wrap items-center justify-center gap-2 sm:order-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onPageChange(currentPage - 1)}
          disabled={currentPage === 1}
          className="h-11 px-3 sm:h-9"
        >
          <ChevronLeft className="h-4 w-4" />
          <span className="ml-1">上一頁</span>
        </Button>

        <div className="flex flex-wrap items-center justify-center gap-1">
          {Array.from({ length: Math.min(totalPages, 5) }).map((_, i) => {
            const pageNumbersToShow = 5;
            let startPage = Math.max(1, currentPage - Math.floor(pageNumbersToShow / 2));
            const endPage = Math.min(totalPages, startPage + pageNumbersToShow - 1);
            startPage = Math.max(1, endPage - pageNumbersToShow + 1);

            const pageNumber = startPage + i;
            if (pageNumber > totalPages) return null;

            const isCurrent = pageNumber === currentPage;
            return (
              <Button
                key={pageNumber}
                type="button"
                variant={isCurrent ? 'default' : 'outline'}
                size="sm"
                aria-current={isCurrent ? 'page' : undefined}
                onClick={() => onPageChange(pageNumber)}
                className={`h-11 min-w-11 px-3 tabular-nums sm:h-9 sm:min-w-9 ${
                  isCurrent ? 'bg-primary text-primary-foreground' : ''
                }`}
              >
                {pageNumber}
              </Button>
            );
          })}
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onPageChange(currentPage + 1)}
          disabled={currentPage === totalPages}
          className="h-11 px-3 sm:h-9"
        >
          <span className="mr-1">下一頁</span>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </nav>
  );
};

export default OrderPagination;
