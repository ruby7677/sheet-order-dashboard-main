import type { ManualOptions } from '@/services/manualOrderService';
import type { ManualOrderFields, PaymentChoice } from '@/components/ManualOrderFormSections';

export const INITIAL_MANUAL_FIELDS: ManualOrderFields = {
  customerName: '',
  phone: '',
  deliveryMethod: '宅配到府',
  district: '',
  area: '',
  address: '',
  storeName: '',
  storeAddress: '',
  storeId: '',
  preferredDate: '',
  preferredTime: '不指定',
  contactMethod: '電話',
  socialAccount: '',
  paymentMethod: '銀行轉帳',
  paymentStatus: '未收費',
  notes: '',
};

export function getAvailableManualDates(
  options: ManualOptions | null,
  method: ManualOrderFields['deliveryMethod']
): string[] {
  if (!options) return [];
  const { start_date: start, end_date: end } = options.delivery.delivery_period;
  const rule =
    method === '來店自取'
      ? { advance_days: 0, exclude_sunday: false }
      : method === '宅配到府'
        ? options.delivery.delivery_rules.home_delivery
        : options.delivery.delivery_rules.store_pickup;
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const minimum = new Date(Date.parse(today) + rule.advance_days * 86400000).toISOString().slice(0, 10);
  const output: string[] = [];
  for (let date = Date.parse(start), last = Date.parse(end); date <= last && output.length <= 366; date += 86400000) {
    const value = new Date(date).toISOString().slice(0, 10);
    if (value >= minimum && (!rule.exclude_sunday || new Date(date).getUTCDay() !== 0)) output.push(value);
  }
  return output;
}

export function validateManualOrderForm(params: {
  options: ManualOptions | null;
  fields: ManualOrderFields;
  quantities: Record<string, number>;
  subtotal: number;
  availableDates: string[];
  paymentChoice: PaymentChoice;
}): string | null {
  const { options, fields, quantities, subtotal, availableDates, paymentChoice } = params;
  if (!options || options.readOnly) return '手抄單設定尚未就緒，請重新載入';
  if (!fields.customerName.trim()) return '請填寫客戶姓名';
  if (!/^0\d{7,9}$/.test(fields.phone.replace(/[\s()+-]/g, ''))) return '請填寫有效的電話號碼';
  if (!subtotal || Object.values(quantities).reduce((a, b) => a + b, 0) > 500) return '請選擇有效商品數量';
  if (
    options.products.some(
      (product) => (quantities[product.id] || 0) > product.stock_quantity || (quantities[product.id] || 0) > 100
    )
  ) {
    return '商品數量超過目前庫存或單筆上限';
  }
  if (!availableDates.includes(fields.preferredDate)) return '請選擇目前檔期可用日期';
  if (!paymentChoice) return '請選擇付款方式';
  if (fields.deliveryMethod === '宅配到府' && (!fields.district.trim() || !fields.area.trim() || !fields.address.trim())) {
    return '請填寫縣市、區域與完整宅配地址';
  }
  if (fields.deliveryMethod === '7-11門市' && !fields.storeId) return '請搜尋並選取取貨門市';
  if (fields.contactMethod !== '電話' && !fields.socialAccount.trim()) return '請填寫社群帳號名稱，或改用電話聯繫';
  return null;
}
