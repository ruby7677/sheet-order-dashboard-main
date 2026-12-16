import React, { useMemo } from 'react';
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import StatusBadge from './StatusBadge';
import PaymentStatusBadge from './PaymentStatusBadge';
import { buildDuplicatePhoneCounts, canonicalizePhone } from '@/services/orderService';
import { Order } from '@/types/order';
import { Trash, AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';

interface OrderListTableProps {
  orders: Order[];
  allOrders: Order[];
  loading: boolean;
  loadError: string;
  selected: string[];
  onSelectAll: (checked: boolean) => void;
  onSelectOrder: (orderId: string, checked: boolean) => void;
  onRowClick: (order: Order) => void;
  onDeleteOrder: (orderId: string) => void;
}

const OrderListTable: React.FC<OrderListTableProps> = ({
  orders,
  allOrders,
  loading,
  loadError,
  selected,
  onSelectAll,
  onSelectOrder,
  onRowClick,
  onDeleteOrder,
}) => {
  const duplicatePhoneCounts = useMemo(() => buildDuplicatePhoneCounts(allOrders), [allOrders]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-gradient-to-r from-slate-50 to-slate-100 border-b-2 border-slate-200">
          <tr className="text-left text-slate-700">
            <th className="p-3 font-semibold w-12 md:w-16">
              <Checkbox
                checked={orders.length > 0 && orders.every(order => selectedSet.has(order.id))}
                onCheckedChange={(checked) => onSelectAll(!!checked)}
                aria-label="Select all orders"
                className="border-slate-400"
              />
            </th>
            <th className="p-3 font-semibold w-16 min-w-[48px] text-center">
              <span className="text-xs">訂單<br/>編號</span>
            </th>
            <th className="p-3 font-semibold w-40 min-w-[120px] max-w-[180px]">客戶資訊</th>
            <th className="p-3 font-semibold w-72 min-w-[200px] max-w-[320px]">商品摘要</th>
            <th className="p-3 font-semibold w-24 min-w-[80px] text-right">總金額</th>
            <th className="p-3 font-semibold w-28 min-w-[112px] whitespace-nowrap">到貨日期</th>
            <th className="p-3 font-semibold w-32 min-w-[120px] max-w-[160px]">備註</th>
            <th className="p-3 font-semibold w-28 min-w-[112px] whitespace-nowrap">訂單狀態</th>
            <th className="p-3 font-semibold w-24 min-w-[100px]">款項狀態</th>
            <th className="p-3 font-semibold w-16 min-w-[64px] text-center">操作</th>
          </tr>
        </thead>
        <tbody className="bg-white divide-y divide-slate-100">
          {loading ? (
            <tr>
              <td colSpan={10} className="p-8 text-center text-slate-500">
                <div className="flex items-center justify-center gap-2">
                  <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-slate-500"></div>
                  載入中...
                </div>
              </td>
            </tr>
          ) : orders.length === 0 && loadError ? (
            <tr>
              <td colSpan={10} className="p-8 text-center text-red-600">訂單清單無法載入，請重新讀取。</td>
            </tr>
          ) : orders.length === 0 ? (
            <tr>
              <td colSpan={10} className="p-8 text-center text-slate-500">
                <div className="flex flex-col items-center gap-2">
                  <div className="text-slate-400 text-lg">📋</div>
                  無訂單資料
                </div>
              </td>
            </tr>
          ) : (
            orders.map((order, index) => (
              <tr
                key={order.id}
                className={cn(
                  "transition-all duration-200 cursor-pointer group",
                  "hover:bg-gradient-to-r hover:from-blue-50/50 hover:to-indigo-50/50",
                  "hover:shadow-sm",
                  selectedSet.has(order.id)
                    ? "bg-gradient-to-r from-blue-100/70 to-indigo-100/70 shadow-sm"
                    : index % 2 === 0 ? "bg-white" : "bg-slate-50/30"
                )}
                onClick={() => onRowClick(order)}
              >
                <td className="p-3 w-10" onClick={(e) => e.stopPropagation()}>
                  <Checkbox
                    checked={selectedSet.has(order.id)}
                    onCheckedChange={(checked) => onSelectOrder(order.id, !!checked)}
                    aria-label={`選擇訂單 ${order.orderNumber}`}
                    className="border-slate-400 data-[state=checked]:bg-blue-600 data-[state=checked]:border-blue-600"
                  />
                </td>
                <td className="p-3 w-24 text-center">
                  <span className="whitespace-nowrap rounded bg-slate-100 px-2 py-1 font-mono text-xs text-slate-600">
                    {order.orderNumber}
                  </span>
                </td>
                <td className="p-3 w-40 max-w-[180px]">
                  <div className="space-y-1">
                    <div className="font-medium text-slate-900 break-words">{order.customer.name}</div>
                    <div className="flex items-center gap-1">
                      <div className="text-xs text-slate-500 break-words font-mono">{order.customer.phone}</div>
                      {(() => { const normalized = canonicalizePhone(order.customer.phone); return normalized !== null && (duplicatePhoneCounts.get(normalized) ?? 0) > 1; })() && (
                        <div title="重複電話號碼">
                          <AlertTriangle className="h-3 w-3 text-red-500 flex-shrink-0" />
                        </div>
                      )}
                    </div>
                  </div>
                </td>
                <td className="p-3 w-72 max-w-[320px]">
                  <div className="text-sm text-slate-700 whitespace-pre-line break-words line-clamp-2">
                    {order.items.map(item => `${item.product} x${item.quantity}`).join('、')}
                  </div>
                </td>
                <td className="p-3 w-24 text-right">
                  <span className="font-semibold text-slate-900">${order.total}</span>
                </td>
                <td className="p-3 w-28 whitespace-nowrap">
                  <span className="whitespace-nowrap text-sm text-slate-700">{order.dueDate}</span>
                </td>
                <td className="p-3 w-32 max-w-[160px]">
                  <div className="text-sm text-slate-600 whitespace-pre-line break-words line-clamp-2">
                    {order.notes || <span className="text-slate-400 italic">無備註</span>}
                  </div>
                </td>
                <td className="p-3">
                  <StatusBadge status={order.status as '訂單確認中' | '已抄單' | '已出貨' | '取消訂單'} />
                </td>
                <td className="p-3">
                  <PaymentStatusBadge status={order.paymentStatus} />
                </td>
                <td className="p-3 w-16 text-center" onClick={(e) => e.stopPropagation()}>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-11 w-11 text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={() => onDeleteOrder(order.id)}
                    aria-label={`刪除訂單 ${order.orderNumber}`}
                  >
                    <Trash className="h-4 w-4" />
                  </Button>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
};

export default OrderListTable;
