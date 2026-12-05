import React from 'react';
import { Button } from "@/components/ui/button";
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
  return (
    <div className="p-4 flex flex-col sm:flex-row justify-between items-center gap-3 border-t">
      <div className="text-sm text-muted-foreground order-2 sm:order-1">
        顯示 {((currentPage - 1) * itemsPerPage) + 1} 至 {Math.min(currentPage * itemsPerPage, totalItems)} 筆，共 {totalItems} 筆
      </div>
      <div className="flex flex-wrap justify-center items-center gap-2 order-1 sm:order-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => onPageChange(currentPage - 1)}
          disabled={currentPage === 1}
          className="px-3 h-11"
        >
          <ChevronLeft className="h-4 w-4" />
          <span className="ml-1">上一頁</span>
        </Button>

        <div className="flex items-center gap-1">
          {/* 顯示頁碼 */}
          {Array.from({ length: Math.min(totalPages, 5) }).map((_, i) => {
            // 計算頁碼顯示邏輯，最多顯示 5 個頁碼
            const pageNumbersToShow = 5;
            let startPage = Math.max(1, currentPage - Math.floor(pageNumbersToShow / 2));
            const endPage = Math.min(totalPages, startPage + pageNumbersToShow - 1);

            // 調整 startPage，確保顯示的頁碼數量是固定的
            startPage = Math.max(1, endPage - pageNumbersToShow + 1);

            const pageNumber = startPage + i;
            // 確保不超過總頁數
            if (pageNumber > totalPages) {return null;}

            return (
              <Button
                key={pageNumber}
                variant={pageNumber === currentPage ? "default" : "outline"}
                size="sm"
                onClick={() => onPageChange(pageNumber)}
                className={`px-3 h-11 min-w-11 ${pageNumber === currentPage ? 'bg-primary text-primary-foreground' : ''}`}
              >
                {pageNumber}
              </Button>
            );
          })}
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => onPageChange(currentPage + 1)}
          disabled={currentPage === totalPages}
          className="px-3 h-11"
        >
          <span className="mr-1">下一頁</span>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
};

export default OrderPagination;
