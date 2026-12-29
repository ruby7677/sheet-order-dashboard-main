export interface FilterCriteria {
  status: string;
  deliveryMethod: string;
  paymentStatus: string;
  lifecycle?: 'active' | 'archived' | 'all';
  dueMissing?: boolean;
  orderType?: '' | 'normal' | 'reship' | 'legacy_import';
  date?: string; // 保留向後兼容性
  dateRange?: {
    startDate?: string;
    endDate?: string;
  };
  search: string;
}
