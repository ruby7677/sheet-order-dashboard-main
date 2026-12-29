import { Order } from '@/types/order';
import { getExternalOrderNote } from '@/services/orderService';

/**
 * 下載快速到店 xlsx
 * @param orders 勾選的訂單
 * @param filename 檔案名稱
 */
export async function createQuickStoreXlsxBuffer(orders: Order[]) {
  const { default: ExcelJS } = await import('exceljs');
  // 建立新的工作簿
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('B2S訂單');

  // 標題行
  const headers = [
    '訂單編號',
    '收件人姓名(必填)',
    '收件人手機(必填)',
    'FB名稱',
    '訂單備註',
    '代收金額',
    '門市編號(必填)',
    '匯款帳戶後五碼',
    '列印張數',
    '溫層'
  ];

  // 設定標題行
  worksheet.addRow(headers);

  // 產生資料行
  orders.forEach((order, idx) => {
    const orderNumber = (idx + 1).toString();
    const name = order.customer.name || '';
    const phone = order.customer.phone || '';
    const fbName = '';
    const notes = getExternalOrderNote(order);
    // 代收金額：已收費、零元補寄單或 0 元訂單一律不代收
    const isZeroOrReship = order.order_type === 'reship' || !(Number(order.total) > 0);
    const cod = (order.paymentStatus === '已收費' || isZeroOrReship)
      ? '0'
      : (order.paymentMethod === '貨到付款' ? order.total : '0');
    // 門市編號：優先讀 D1 獨立欄位 store_id（6 碼），次選才從地址尾端擷取 6 碼數字
    const explicitStoreId = (order.store_id || '').trim();
    let storeCode = /^\d{6}$/.test(explicitStoreId) ? explicitStoreId : '';
    if (!storeCode) {
      const match = (order.deliveryAddress || '').match(/(\d{6})$/);
      if (match) { storeCode = match[1]; }
    }
    const bankCode = '';
    const printCount = '1';
    const temp = '0002';

    worksheet.addRow([orderNumber, name, phone, fbName, notes, cod, storeCode, bankCode, printCount, temp]);
  });

  return workbook.xlsx.writeBuffer();
}

export async function downloadQuickStoreXlsx(orders: Order[], filename = '快速到店訂單.xlsx') {
  const buffer = await createQuickStoreXlsxBuffer(orders);
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(url);
}
