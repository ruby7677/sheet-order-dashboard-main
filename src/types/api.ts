// API 相關類型定義

// API 基本回應格式
export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
}

export interface OrderPagination {
  next_cursor: string | null;
  total?: number;
  page_size: number;
  snapshot_revision?: string;
  has_more?: boolean;
}

export interface OrdersPageResponse extends ApiResponse<SheetRowData[]> {
  pagination?: OrderPagination;
  missing_due_date_count?: number;
  code?: string;
}

// Google Sheets / D1 API 原始資料格式
export interface SheetRowData {
  // 基本訂單資訊
  createdAt?: string;
  created_at?: string;
  created_at_precision?: string;
  id?: string;
  revision?: string | number;
  priced_items?: Array<{product_id:string;product:string;quantity:number;price:number;subtotal:number}> | null;
  order_items?: Array<{id:number;product_id:string|null;product_name:string;unit_price_cents:number|null;quantity:number;allocated_quantity:number;sort_order:number}>;
  can_manage?: boolean;
  can_edit_items?: boolean;
  historical?: boolean;
  operation_pending?: boolean;
  price_options?: Array<{product_id:string;name:string;price:number}>;
  orderNumber?: string;
  order_number?: string;
  legacy_order_number?: string;
  customer_id?: string | null;
  parent_order_id?: string | null;
  order_type?: 'normal' | 'reship' | 'legacy_import';
  source?: string;
  inventory_authority?: 'd1_items' | 'legacy_proof' | 'none';
  lifecycle_state?: 'active' | 'archived';
  archived_at?: string | null;
  archived_by?: string | null;
  amount_state?: 'exact' | 'total_only' | 'unknown';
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
  has_shipped?: boolean;
  stock_restored?: boolean;
  customerName?: string;
  customerPhone?: string;
  items_summary?: string;
  items?: string | Array<{product: string; quantity: number; price: number}>;
  amount?: number | string;
  dueDate?: string;
  deliveryTime?: string;
  note?: string;
  status?: string;
  deliveryMethod?: string;
  deliveryAddress?: string;
  paymentMethod?: string;
  paymentStatus?: string;
  
  // 中文欄位名稱支援
  備註?: string;
  訂單時間?: string;
  款項?: string;
  姓名?: string;
  電話?: string;
  
  // 支援陣列索引存取
  [index: number]: unknown;
  
  // 客戶物件（某些情況下可能存在）
  customer?: {
    name?: string;
    phone?: string;
    note?: string;
  };
}

// API 錯誤類型
export interface ApiError {
  message: string;
  code?: string | number;
  details?: unknown;
}

// 刪除訂單回應格式
export interface DeleteOrderResponse {
  reorder_result?: { success: boolean; message?: string; updated_rows: number };
  success: boolean;
  message?: string;
  orderNumber?: string;
  reorderInfo?: {
    movedOrders: Array<{
      id: string;
      oldPosition: number;
      newPosition: number;
    }>;
  };
}

// 批次刪除回應格式
export interface BatchDeleteOrdersResponse {
  success: boolean;
  results: Array<{
    id: string;
    success: boolean;
    message: string;
    orderNumber?: string;
  }>;
  totalDeleted: number;
  totalFailed: number;
  message?: string;
}
