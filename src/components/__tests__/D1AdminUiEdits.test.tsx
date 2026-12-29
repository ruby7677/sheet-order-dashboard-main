import React from 'react';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import CustomerFilters from '../CustomerFilters';
import { D1OrderDetailsDialog } from '../D1OrderEditDialogs';
import type { Order } from '@/types/order';

const mockFetch = vi.fn();

const storeOrder: Order = {
  id: '11111111-1111-4111-8111-111111111111',
  revision: 3,
  isD1: true,
  source: 'sheet_import',
  orderNumber: 'LEG-O-1',
  customer: { name: '林小姐', phone: '0912345678' },
  items: [],
  total: 300,
  status: '已抄單',
  createdAt: '',
  deliveryMethod: '7-11門市',
  deliveryAddress: '仁愛門市 123456',
  store_id: '123456',
  dueDate: '2026-12-31',
  deliveryTime: '',
  paymentMethod: '',
  paymentStatus: '未收費',
  customer_note: '',
  admin_note: '請下午送達',
  notes: '請下午送達',
};

beforeEach(() => {
  mockFetch.mockReset();
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('fetch', mockFetch);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('D1 details dialog guards and tag filter', () => {
  const renderDialog = () => render(<D1OrderDetailsDialog order={storeOrder} open onClose={vi.fn()} onSaved={vi.fn()} />);
  const save = () => fireEvent.click(screen.getByRole('button', { name: '儲存變更' }));

  it('labels imported notes, warns on override, and shows blank payment as 未指定 (N1, N5)', () => {
    renderDialog();
    expect(screen.getByLabelText('匯入原備註（客戶備註空白時會列印於託運單）')).toHaveValue('請下午送達');
    expect(screen.getByLabelText('付款方式')).toHaveDisplayValue('未指定');
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.change(screen.getByLabelText(/客戶備註（對外/), { target: { value: '易碎' } });
    expect(screen.getByRole('status')).toHaveTextContent('不再列印匯入原備註');
  });

  it('blocks mismatched store suffix and unchanged store address when switching to home delivery (N4)', () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText(/配送地址／門市顯示/), { target: { value: '仁愛門市 654321' } });
    save();
    expect(screen.getByRole('alert')).toHaveTextContent('地址尾碼 654321');

    fireEvent.change(screen.getByLabelText(/配送地址／門市顯示/), { target: { value: '仁愛門市 123456' } });
    fireEvent.change(screen.getByLabelText('配送方式'), { target: { value: '宅配到府' } });
    save();
    expect(screen.getByRole('alert')).toHaveTextContent('請將地址更新為收件人的宅配地址');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('debounces D1 tag input by 300ms and applies immediately on Enter (N7)', () => {
    vi.useFakeTimers();
    const onFilterChange = vi.fn();
    render(<CustomerFilters value={{}} refreshTrigger={0} isD1Mode onFilterChange={onFilterChange} />);
    const input = screen.getByLabelText(/客戶標籤/);
    fireEvent.change(input, { target: { value: '熟' } });
    fireEvent.change(input, { target: { value: '熟客' } });
    expect(onFilterChange).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(300); });
    expect(onFilterChange.mock.calls).toEqual([[{ tag: '熟客' }]]);

    fireEvent.change(input, { target: { value: '團購主' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onFilterChange).toHaveBeenLastCalledWith({ tag: '團購主' });
    act(() => { vi.advanceTimersByTime(300); });
    expect(onFilterChange).toHaveBeenCalledTimes(2);
  });
});
