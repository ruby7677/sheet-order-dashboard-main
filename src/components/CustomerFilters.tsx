import { useState, useEffect, useId } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

import { CustomerFilterCriteria } from '../types/customer';
import { fetchCustomers } from '../services/customerService';

interface CustomerFiltersProps {
  value: CustomerFilterCriteria;
  refreshTrigger: number;
  onFilterChange: (filters: CustomerFilterCriteria) => void;
}

export default function CustomerFilters({ value, refreshTrigger, onFilterChange }: CustomerFiltersProps) {
  const [regions, setRegions] = useState<string[]>(['所有地區']);
  const [products, setProducts] = useState<string[]>(['所有商品']);
  const [optionsError, setOptionsError] = useState('');

  const uid = useId();
  const regionId = `customer-region-${uid}`;
  const countId = `customer-count-${uid}`;
  const itemId = `customer-item-${uid}`;

  useEffect(() => {
    let cancelled = false;
    const loadFilterOptions = async () => {
      try {
        const customers = await fetchCustomers();
        if (cancelled) return;
        setOptionsError('');

        const uniqueRegions = new Set<string>(['所有地區']);
        const uniqueProducts = new Set<string>(['所有商品']);
        customers.forEach((customer) => {
          if (customer.region) uniqueRegions.add(customer.region);
          customer.purchasedItems.forEach((item) => uniqueProducts.add(item));
        });
        setRegions(Array.from(uniqueRegions));
        setProducts(Array.from(uniqueProducts));
      } catch (error) {
        if (cancelled) return;
        setOptionsError(error instanceof Error ? error.message : '篩選選項目前無法讀取。');
      }
    };

    void loadFilterOptions();
    return () => {
      cancelled = true;
    };
  }, [refreshTrigger]);

  return (
    <div className="space-y-3">
      {optionsError && (
        <p role="alert" className="text-sm text-destructive">
          客戶篩選選項載入失敗：{optionsError}
        </p>
      )}

      <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-3">
        <div className="space-y-1">
          <label htmlFor={regionId} className="text-xs font-medium text-muted-foreground">
            地區
          </label>
          <Select value={value.region || '所有地區'}
            onValueChange={next => onFilterChange({ region: next === '所有地區' ? undefined : next })}>
            <SelectTrigger id={regionId} className="h-11 w-full text-base lg:h-9 lg:text-sm">
              <SelectValue placeholder="所有地區" />
            </SelectTrigger>
            <SelectContent>
              {regions.map((r) => (
                <SelectItem key={r} value={r}>
                  {r}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <label htmlFor={countId} className="text-xs font-medium text-muted-foreground">
            購買次數
          </label>
          <Select value={value.purchaseCount || '所有次數'}
            onValueChange={next => onFilterChange({ purchaseCount: next === '所有次數' ? undefined : next })}>
            <SelectTrigger id={countId} className="h-11 w-full text-base lg:h-9 lg:text-sm">
              <SelectValue placeholder="所有購買次數" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="所有次數">所有購買次數</SelectItem>
              <SelectItem value="1">購買 1 次</SelectItem>
              <SelectItem value="2-5">購買 2-5 次</SelectItem>
              <SelectItem value="5+">購買超過 5 次</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <label htmlFor={itemId} className="text-xs font-medium text-muted-foreground">
            購買商品
          </label>
          <Select value={value.purchasedItem || '所有商品'}
            onValueChange={next => onFilterChange({ purchasedItem: next === '所有商品' ? undefined : next })}>
            <SelectTrigger id={itemId} className="h-11 w-full text-base lg:h-9 lg:text-sm">
              <SelectValue placeholder="所有商品" />
            </SelectTrigger>
            <SelectContent>
              {products.map((p) => (
                <SelectItem key={p} value={p}>
                  {p}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  );
}
