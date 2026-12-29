import { downloadBlackCatXls, printOrders, openOrderPrintWindow } from '@/utils/exportUtils';
import { downloadQuickStoreXlsx } from '@/utils/exportQuickStoreXlsx';
import { fetchOrders } from '@/services/orderService';
import { useToast } from '@/hooks/use-toast';
import type { FilterCriteria } from '@/types/filters';

export function useOrderExports(selected: string[], filters: FilterCriteria) {
  const { toast } = useToast();
  const resolveSelectedOrders = async () => {
    const scopeFilters = filters.lifecycle && filters.lifecycle !== 'active'
      ? { lifecycle: filters.lifecycle }
      : undefined;
    const orders = await fetchOrders(scopeFilters);
    return orders.filter((order) => selected.includes(order.id));
  };
  const handleDownloadQuickStoreXlsx = async () => {
    if (selected.length === 0) {
      toast({ title: '提示', description: '請勾選要匯出的訂單' });
      return;
    }
    try {
      const selectedOrders = await resolveSelectedOrders();
      if (selectedOrders.length === 0) {
        toast({ title: '提示', description: '請勾選要匯出的訂單' });
        return;
      }
      await downloadQuickStoreXlsx(selectedOrders, `快速到店訂單_${new Date().toISOString().split('T')[0]}.xlsx`);
      toast({ title: '成功', description: '快速到店 xlsx 已下載' });
    } catch (error) {
      console.error('Failed to download QuickStore xlsx:', error);
      toast({ title: '錯誤', description: '下載快速到店 xlsx 失敗', variant: 'destructive' });
    }
  };

  const handlePrintSelected = async () => {
    if (selected.length === 0) {
      toast({ title: '提示', description: '請選擇要列印的訂單' });
      return;
    }
    const printWindow = openOrderPrintWindow();
    if (!printWindow) {
      toast({ title: '請允許彈出視窗以列印訂單', variant: 'destructive' });
      return;
    }
    try {
      const selectedOrders = await resolveSelectedOrders();
      if (selectedOrders.length === 0) {
        printWindow.close();
        toast({ title: '提示', description: '請選擇要列印的訂單' });
        return;
      }
      printOrders(selectedOrders, printWindow);
    } catch {
      if (!printWindow.closed) printWindow.close();
      toast({ title: '錯誤', description: '列印失敗', variant: 'destructive' });
    }
  };

  const handleDownloadBlackCatXls = async () => {
    if (selected.length === 0) {
      toast({ title: '提示', description: '請勾選要匯出的訂單' });
      return;
    }
    try {
      const selectedOrders = await resolveSelectedOrders();
      if (selectedOrders.length === 0) {
        toast({ title: '提示', description: '請勾選要匯出的訂單' });
        return;
      }
      await downloadBlackCatXls(selectedOrders, `宅配到府訂單_${new Date().toISOString().split('T')[0]}.xlsx`);
      toast({ title: '成功', description: 'Excel 檔案已下載（宅配到府系統專用格式）' });
    } catch (error) {
      console.error('Failed to download Excel:', error);
      toast({ title: '錯誤', description: '下載 Excel 檔案失敗', variant: 'destructive' });
    }
  };

  return { handleDownloadQuickStoreXlsx, handlePrintSelected, handleDownloadBlackCatXls };
}
