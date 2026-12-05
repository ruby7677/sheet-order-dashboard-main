import React, { useState } from 'react';
import { Button } from "@/components/ui/button";
import { Trash2 } from 'lucide-react';

interface OrderBatchToolbarProps {
  selectedCount: number;
  batchLoading: boolean;
  onUpdateStatus: (status: '訂單確認中' | '已抄單' | '已出貨' | '取消訂單') => Promise<boolean>;
  onUpdatePayment: (status: string) => Promise<boolean>;
  onBatchDelete: () => void;
}

const OrderBatchToolbar: React.FC<OrderBatchToolbarProps> = ({
  selectedCount,
  batchLoading,
  onUpdateStatus,
  onUpdatePayment,
  onBatchDelete,
}) => {
  const [batchOrderStatus, setBatchOrderStatus] = useState('');
  const [batchPaymentStatus, setBatchPaymentStatus] = useState('');

  return (
    /* 批次操作區塊 - 優化設計 */
    <div className="border-b bg-gradient-to-r from-orange-50 to-red-50 p-3">
      <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
        <div className="flex items-center gap-2 text-sm font-medium text-orange-700">
          <span className="bg-orange-100 px-2 py-1 rounded-full text-xs">
            已選擇 {selectedCount} 筆
          </span>
          批次操作:
        </div>

        <div className="flex flex-wrap gap-2 items-center">
          {/* 訂單狀態批次更新 */}
          <div className="flex items-center gap-1">
            <select
              className="border border-orange-200 rounded px-2 py-1 text-sm bg-white focus:ring-2 focus:ring-orange-300 focus:border-orange-300"
              value={batchOrderStatus}
              onChange={e => setBatchOrderStatus(e.target.value)}
              disabled={batchLoading}
            >
              <option value="">選擇訂單狀態</option>
              <option value="訂單確認中">訂單確認中</option>
              <option value="已抄單">已抄單</option>
              <option value="已出貨">已出貨</option>
              <option value="取消訂單">取消訂單</option>
            </select>
            <Button
              onClick={async () => {
                if (!batchOrderStatus || selectedCount === 0) {return;}
                const ok = await onUpdateStatus(batchOrderStatus as '訂單確認中' | '已抄單' | '已出貨' | '取消訂單');
                if (ok) {
                  setBatchOrderStatus('');
                }
              }}
              disabled={!batchOrderStatus || batchLoading}
              size="sm"
              className="h-8 px-3 bg-orange-600 hover:bg-orange-700"
            >
              更新狀態
            </Button>
          </div>

          {/* 款項狀態批次更新 */}
          <div className="flex items-center gap-1">
            <select
              className="border border-orange-200 rounded px-2 py-1 text-sm bg-white focus:ring-2 focus:ring-orange-300 focus:border-orange-300"
              value={batchPaymentStatus}
              onChange={e => setBatchPaymentStatus(e.target.value)}
              disabled={batchLoading}
            >
              <option value="">選擇款項狀態</option>
              <option value="未收費">未收費</option>
              <option value="已收費">已收費</option>
              <option value="待轉帳">待轉帳</option>
              <option value="未全款">未全款</option>
              <option value="特殊">特殊</option>
            </select>
            <Button
              onClick={async () => {
                if (!batchPaymentStatus || selectedCount === 0) {return;}
                const ok = await onUpdatePayment(batchPaymentStatus);
                if (ok) {
                  setBatchPaymentStatus('');
                }
              }}
              disabled={!batchPaymentStatus || batchLoading}
              size="sm"
              className="h-8 px-3 bg-red-600 hover:bg-red-700"
            >
              更新款項
            </Button>
          </div>

          {/* 批次刪除按鈕 */}
          <div className="flex items-center gap-1">
            <Button
              onClick={onBatchDelete}
              disabled={selectedCount === 0 || batchLoading}
              size="sm"
              className="h-8 px-3 bg-red-700 hover:bg-red-800 text-white border-2 border-red-700 hover:border-red-800 font-medium"
            >
              <Trash2 className="h-3 w-3 mr-1" />
              批次刪除 ({selectedCount})
            </Button>
          </div>

          {batchLoading && (
            <div className="flex items-center gap-1 text-sm text-orange-600">
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-orange-600"></div>
              處理中...
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default OrderBatchToolbar;
