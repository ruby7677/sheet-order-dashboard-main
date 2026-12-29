// 客戶資料類型定義

export interface Customer {
  id: string;
  name: string;
  phone: string;
  deliveryMethod: string;
  address: string;
  contactMethod: string;
  socialId: string;
  orderTime?: string;
  items?: string;
}

export interface D1CustomerStats {
  verified_order_count: number;
  legacy_order_count: number;
  legacy_unknown_count: number;
  reship_order_count: number;
  exact_revenue_cents: number;
  aov_cents: number | null;
  last_order_at: string | null;
  exact_revenue_since?: string | null;
}

export interface D1FrequentAddress {
  delivery_method: string;
  delivery_address: string;
  store_id: string;
  store_name: string;
  store_address: string;
  use_count: number;
  last_used_at: string;
}

export interface CustomerWithStats extends Customer {
  purchaseCount: number;
  /** 依購買次數由多到少排序的品名。 */
  purchasedItems: string[];
  /** 品名 → 出現過的購買紀錄數。 */
  itemCounts?: Record<string, number>;
  region: string; // 地區，從地址中提取
  /** Full E.164 phone for comparison. Null marks a preserved invalid legacy row. */
  normalizedPhone?: string | null;
  /** Original Sheet rows retained behind the phone-group view. */
  sourceRecords?: CustomerSourceRecord[];
  /** D1 主庫擴充欄位 */
  isD1?: boolean;
  revision?: number;
  tags?: string[];
  internal_note?: string;
  line_user_id?: string | null;
  d1Stats?: D1CustomerStats;
  /** invalid_phone 分頁的孤立訂單中繼資訊 */
  invalidOrderNumber?: string;
  invalidOrderStatus?: string;
  invalidOrderTotal?: number | null;
}

export interface CustomerSourceRecord {
  rowId: string;
  name: string;
  phone: string;
  deliveryMethod: string;
  address: string;
  orderTime: string;
  items: string;
}

export interface CustomerStats {
  total: number;
  regions: { [key: string]: number }; // 各地區客戶數量
  purchaseCounts: { [key: string]: number }; // 購買次數分佈
}

export interface CustomerFilterCriteria {
  region?: string;
  purchaseCount?: string; // '1', '2-5', '5+'
  purchasedItem?: string;
  search?: string;
  tab?: 'linked' | 'invalid_phone';
  tag?: string;
}
