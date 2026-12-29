export interface OrderItem {
  id?: number;
  product_id?: string | null;
  product: string;
  price: number;
  quantity: number;
  allocated_quantity?: number;
  subtotal: number;
}

export type PaymentStatus = '未收費' | '已收費' | '待轉帳' | '未全款' | '特殊' | '';
export type OrderType = 'normal' | 'reship' | 'legacy_import';
export type OrderLifecycleState = 'active' | 'archived';
export type OrderAmountState = 'exact' | 'total_only' | 'unknown';
export type OrderStatusValue = '訂單確認中' | '已抄單' | '已出貨' | '取消訂單' | 'legacy_status_unknown';

export interface Order {
  id: string;
  revision?: string | number;
  isD1?: boolean;
  can_manage?: boolean;
  can_edit_items?: boolean;
  unitPricesConfirmed?: boolean;
  historical?: boolean;
  operation_pending?: boolean;
  price_options?: Array<{product_id:string;name:string;price:number}>;
  orderNumber: string;
  legacy_order_number?: string;
  customer_id?: string | null;
  parent_order_id?: string | null;
  order_type?: OrderType;
  source?: string;
  inventory_authority?: 'd1_items' | 'legacy_proof' | 'none';
  lifecycle_state?: OrderLifecycleState;
  archived_at?: string | null;
  archived_by?: string | null;
  amount_state?: OrderAmountState;
  subtotal_cents?: number | null;
  shipping_cents?: number | null;
  adjustment_cents?: number;
  total_cents?: number | null;
  store_id?: string;
  store_name?: string;
  store_address?: string;
  contact_method?: string;
  social_account?: string;
  customer_note?: string;
  admin_note?: string;
  legacy_due_date_raw?: string;
  legacy_unparsed?: boolean;
  raw_items_summary?: string;
  has_shipped?: boolean;
  stock_restored?: boolean;
  created_at_precision?: string;
  customer: {
    name: string;
    phone: string;
  };
  items: OrderItem[];
  total: number;
  status: OrderStatusValue;
  createdAt: string;
  deliveryMethod: string;
  deliveryAddress: string;
  dueDate: string;
  deliveryTime: string;
  paymentMethod: string;
  notes: string;
  paymentStatus?: PaymentStatus;
}

export interface OrderStats {
  total: number;
  pending: number;
  processing: number;
  completed: number;
  canceled: number;
  unpaid: number; // 未收費訂單數量
  totalAmount: number; // 所有訂單總金額
  totalRadishCake: number; // 原味蘿蔔糕總數量
  totalTaroCake: number; // 芋頭粿總數量
  totalHKRadishCake: number; // 台式鹹蘿蔔糕總數量
  totaltest: number; // 鳳梨豆腐乳總數量
}

export type DeliveryMethod = '7-11門市' | '宅配到府' | '門市取貨';
export type OrderStatus = '訂單確認中' | '已抄單' | '已出貨' | '取消訂單';
export type PaymentMethod = '貨到付款' | '銀行轉帳';
