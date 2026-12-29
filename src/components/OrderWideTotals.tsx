import React from 'react';
import { Badge } from '@/components/ui/badge';
import type { ProductQuantitySummary, WideTotalsResult } from '@/utils/orderWideTable';

interface OrderWideTotalsProps {
  totals: WideTotalsResult;
  visibleOptionalColCount: number;
  isD1Mode: boolean;
  isActiveLifecycle: boolean;
  totalLoadedCount: number;
}

const renderItemChips = (
  label: string,
  items: ProductQuantitySummary[],
  toneClass: string
) => {
  if (items.length === 0) return null;
  const totalBoxes = items.reduce((sum, item) => sum + item.quantity, 0);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className={`font-semibold whitespace-nowrap ${toneClass}`}>
        {label}（{totalBoxes}）：
      </span>
      {items.map((item) => (
        <span
          key={item.product}
          className="inline-flex items-center rounded border border-border bg-card px-1.5 py-0.5 text-[11px] text-foreground tabular-nums"
        >
          {item.product} ×{item.quantity}
        </span>
      ))}
    </div>
  );
};

const OrderWideTotals: React.FC<OrderWideTotalsProps> = ({
  totals,
  visibleOptionalColCount,
  isD1Mode,
  isActiveLifecycle,
  totalLoadedCount,
}) => {
  const summaryColSpan = Math.max(1, visibleOptionalColCount);

  return (
    <tfoot className="sticky bottom-0 z-15 bg-slate-100 text-xs dark:bg-slate-900">
      <tr className="text-foreground">
        {/* 凍結交叉角 1：勾選欄 */}
        <td className="sticky left-0 z-20 w-[44px] min-w-[44px] max-w-[44px] border-t-2 border-r border-border bg-slate-100 px-2 py-2.5 text-center font-semibold dark:bg-slate-900">
          Σ
        </td>

        {/* 凍結交叉角 2：訂單編號欄 */}
        <td className="sticky left-[44px] z-20 w-[128px] min-w-[128px] max-w-[128px] border-t-2 border-r border-border bg-slate-100 px-2.5 py-2.5 align-top dark:bg-slate-900">
          <div className="font-semibold text-foreground">篩選合計</div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            {isActiveLifecycle ? '全部篩選結果' : `僅含已載入 ${totalLoadedCount} 筆`}
          </div>
        </td>

        {/* 凍結交叉角 3（xl 凍結）：客戶姓名欄 */}
        <td className="w-[144px] min-w-[144px] max-w-[144px] border-t-2 border-r border-border bg-slate-100 px-2.5 py-2.5 align-top xl:sticky xl:left-[172px] xl:z-20 dark:bg-slate-900">
          <div className="font-semibold tabular-nums">有效 {totals.activeCount} 筆</div>
          <div className="mt-0.5 flex flex-wrap gap-1 text-[11px] text-muted-foreground tabular-nums">
            {totals.reshipCount > 0 && <span>含補寄 {totals.reshipCount}</span>}
            {totals.canceledCount > 0 && <span>已取消 {totals.canceledCount}</span>}
            {totals.mismatchedCount > 0 && (
              <span className="text-amber-700 dark:text-amber-300">
                不符篩選 {totals.mismatchedCount}
              </span>
            )}
          </div>
        </td>

        {/* 右側合併摘要區：金額＋待出貨／已出貨／狀態不明分列＋口徑註記 */}
        <td
          colSpan={summaryColSpan}
          className="min-w-[320px] border-t-2 border-border bg-slate-100 px-3 py-2.5 align-top dark:bg-slate-900"
        >
          <div className="w-0 min-w-full space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-foreground tabular-nums">
                有效金額：NT$ {totals.totalAmount.toLocaleString('zh-TW')}
              </span>
              {totals.totalOnlyCount > 0 && (
                <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                  含待核價 {totals.totalOnlyCount} 筆
                </Badge>
              )}
              {totals.unknownAmountCount > 0 && (
                <Badge
                  variant="outline"
                  className="h-5 border-amber-400 bg-amber-50 px-1.5 text-[10px] text-amber-900 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200"
                >
                  含金額不明 {totals.unknownAmountCount} 筆
                </Badge>
              )}
              {totals.unparsedItemsCount > 0 && (
                <Badge
                  variant="outline"
                  className="h-5 border-amber-400 bg-amber-50 px-1.5 text-[10px] text-amber-900 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200"
                >
                  {totals.unparsedItemsCount} 筆品項需人工核對
                </Badge>
              )}
              {!isD1Mode && (
                <span className="text-[11px] text-amber-800 dark:text-amber-300">
                  數量依文字推算，請人工核對
                </span>
              )}
              <span className="text-[11px] text-muted-foreground">
                已排除取消單（與上方儀表板口徑不同）
              </span>
            </div>

            <div className="space-y-1">
              {renderItemChips('待出貨', totals.pendingItems, 'text-sky-800 dark:text-sky-300')}
              {renderItemChips('已出貨', totals.shippedItems, 'text-emerald-800 dark:text-emerald-300')}
              {renderItemChips(
                '狀態不明',
                totals.unknownStatusItems,
                'text-amber-800 dark:text-amber-300'
              )}
              {totals.pendingItems.length === 0 &&
                totals.shippedItems.length === 0 &&
                totals.unknownStatusItems.length === 0 && (
                  <span className="text-[11px] text-muted-foreground">目前無可加總之商品數量</span>
                )}
            </div>
          </div>
        </td>
      </tr>
    </tfoot>
  );
};

export default OrderWideTotals;
