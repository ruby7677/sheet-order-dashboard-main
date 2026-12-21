import type { ManualOptions } from '@/services/manualOrderService';

/** 合成商品與檔期；搭配 fake timers 固定「今天」為台北 2026-01-10。 */
export const FIXED_NOW = new Date('2026-01-10T04:00:00Z');

export const OPTIONS: ManualOptions = {
  products: [
    { id: 'p-radish', name: '原味蘿蔔糕', price: 250, unit: '條', stock_quantity: 50, stock_status: 'available', is_active: true },
    { id: 'p-taro', name: '芋頭粿', price: 350, unit: '條', stock_quantity: 50, stock_status: 'available', is_active: true },
    { id: 'p-hk', name: '台式鹹蘿蔔糕', price: 350, unit: '條', stock_quantity: 50, stock_status: 'available', is_active: true },
  ],
  delivery: {
    delivery_period: { start_date: '2026-01-01', end_date: '2026-03-31' },
    delivery_rules: {
      home_delivery: { advance_days: 1, exclude_sunday: true },
      store_pickup: { advance_days: 2, exclude_sunday: false },
    },
  },
  revision: 1,
  readOnly: false,
};

export const SINGLE_PRODUCT_OPTIONS: ManualOptions = { ...OPTIONS, products: [OPTIONS.products[0]] };
