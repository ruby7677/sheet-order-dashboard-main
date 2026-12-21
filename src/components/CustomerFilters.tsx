import React, { useState, useEffect, useId, forwardRef, useImperativeHandle } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Search, X } from 'lucide-react';

import { CustomerFilterCriteria } from '../types/customer';
import { fetchCustomers } from '../services/customerService';

interface CustomerFiltersProps {
  onFilterChange: (filters: Partial<CustomerFilterCriteria>) => void;
}

export interface CustomerFiltersRef {
  resetFilters: () => void;
}

const CustomerFilters = forwardRef<CustomerFiltersRef, CustomerFiltersProps>(
  ({ onFilterChange }, ref) => {
    const [region, setRegion] = useState<string>('所有地區');
    const [purchaseCount, setPurchaseCount] = useState<string>('所有次數');
    const [purchasedItem, setPurchasedItem] = useState<string>('所有商品');
    const [search, setSearch] = useState<string>('');
    const [regions, setRegions] = useState<string[]>(['所有地區']);
    const [products, setProducts] = useState<string[]>(['所有商品']);
    const [optionsError, setOptionsError] = useState('');

    const uid = useId();
    const regionId = `customer-region-${uid}`;
    const countId = `customer-count-${uid}`;
    const itemId = `customer-item-${uid}`;
    const searchId = `customer-search-${uid}`;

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
    }, []);

    const handleRegionChange = (value: string) => {
      setRegion(value);
      onFilterChange({ region: value });
    };

    const handlePurchaseCountChange = (value: string) => {
      setPurchaseCount(value);
      onFilterChange({ purchaseCount: value === '所有次數' ? undefined : value });
    };

    const handlePurchasedItemChange = (value: string) => {
      setPurchasedItem(value);
      onFilterChange({ purchasedItem: value });
    };

    const handleSearch = (e: React.FormEvent) => {
      e.preventDefault();
      onFilterChange({
        region,
        purchaseCount: purchaseCount === '所有次數' ? undefined : purchaseCount,
        purchasedItem,
        search,
      });
    };

    const handleClearSearch = () => {
      setSearch('');
      onFilterChange({
        region,
        purchaseCount: purchaseCount === '所有次數' ? undefined : purchaseCount,
        purchasedItem,
        search: '',
      });
    };

    const resetAllFilters = () => {
      setRegion('所有地區');
      setPurchaseCount('所有次數');
      setPurchasedItem('所有商品');
      setSearch('');
      onFilterChange({
        region: '所有地區',
        purchaseCount: undefined,
        purchasedItem: '所有商品',
        search: '',
      });
    };

    useImperativeHandle(ref, () => ({
      resetFilters: resetAllFilters,
    }));

    return (
      <div className="space-y-3">
        {optionsError && (
          <p role="alert" className="text-sm text-destructive">
            客戶篩選選項載入失敗：{optionsError}
          </p>
        )}

        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          <div className="space-y-1">
            <label htmlFor={regionId} className="text-xs font-medium text-muted-foreground">
              地區
            </label>
            <Select value={region} onValueChange={handleRegionChange}>
              <SelectTrigger id={regionId} className="h-11 w-full text-base sm:h-9 sm:text-sm">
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
            <Select value={purchaseCount} onValueChange={handlePurchaseCountChange}>
              <SelectTrigger id={countId} className="h-11 w-full text-base sm:h-9 sm:text-sm">
                <SelectValue placeholder="所有購買次數" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="所有次數">所有購買次數</SelectItem>
                <SelectItem value="1">購買 1 次</SelectItem>
                <SelectItem value="2-5">購買 2-5 次</SelectItem>
                <SelectItem value="5+">購買 5 次以上</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <label htmlFor={itemId} className="text-xs font-medium text-muted-foreground">
              購買商品
            </label>
            <Select value={purchasedItem} onValueChange={handlePurchasedItemChange}>
              <SelectTrigger id={itemId} className="h-11 w-full text-base sm:h-9 sm:text-sm">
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

          <div className="space-y-1 sm:col-span-2 lg:col-span-3 xl:col-span-2">
            <label htmlFor={searchId} className="text-xs font-medium text-muted-foreground">
              搜尋客戶
            </label>
            <form onSubmit={handleSearch} className="flex w-full gap-1.5">
              <Input
                id={searchId}
                placeholder="搜尋客戶姓名、電話或地址"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-11 flex-1 text-base sm:h-9 sm:text-sm"
              />
              {search !== '' && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="清除客戶搜尋"
                  onClick={handleClearSearch}
                  className="h-11 w-11 shrink-0 sm:h-9 sm:w-9"
                >
                  <X className="h-4 w-4" />
                </Button>
              )}
              <Button
                type="submit"
                variant="outline"
                size="icon"
                aria-label="套用客戶搜尋"
                className="h-11 w-11 shrink-0 hover:bg-primary/10 sm:h-9 sm:w-9"
              >
                <Search className="h-4 w-4 text-primary" />
              </Button>
            </form>
          </div>
        </div>
      </div>
    );
  }
);

CustomerFilters.displayName = 'CustomerFilters';

export default CustomerFilters;
