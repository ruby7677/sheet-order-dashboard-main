import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { Order } from '@/types/order';
import type { FilterCriteria } from '@/types/filters';

const fetchOrders = vi.fn();
vi.mock('@/services/orderService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/orderService')>()),
  fetchOrders: (...args: unknown[]) => fetchOrders(...args),
  clearOrderCache: vi.fn(),
}));

import OrderList from '../OrderList';

function order(id: string, orderNumber: string): Order {
  return {
    id, orderNumber, customer: { name: 'QA_CUSTOMER', phone: '0900000000' }, items: [], total: 0,
    status: '訂單確認中', createdAt: '2026-12-01', deliveryMethod: '宅配到府', deliveryAddress: '',
    dueDate: '2026-12-10', deliveryTime: '', paymentMethod: '', notes: '', paymentStatus: '',
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}

const filtersA: FilterCriteria = { status: '已抄單', deliveryMethod: '', paymentStatus: '', search: '' };
const filtersB: FilterCriteria = { status: '已出貨', deliveryMethod: '', paymentStatus: '', search: '' };
const props = { onOrderClick: vi.fn(), onOrdersChange: vi.fn(), selected: [], onSelectedChange: vi.fn() };

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
});

afterEach(() => {
  cleanup();
  fetchOrders.mockReset();
});

describe('OrderList loading', () => {
  it('keeps the newest filter result when an older request resolves later', async () => {
    const first = deferred<Order[]>();
    const second = deferred<Order[]>();
    fetchOrders.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const view = render(<OrderList filters={filtersA} {...props} />);
    view.rerender(<OrderList filters={filtersB} {...props} />);

    await act(async () => { second.resolve([order('b', 'ORD-NEW')]); });
    await act(async () => { first.resolve([order('a', 'ORD-OLD')]); });

    await waitFor(() => expect(screen.getByText('ORD-NEW')).toBeInTheDocument());
    expect(screen.queryByText('ORD-OLD')).not.toBeInTheDocument();
  });

  it('prunes the current selection, not the one from the last filter change, on orders:reload', async () => {
    fetchOrders.mockResolvedValue([order('a', 'ORD-A'), order('b', 'ORD-B'), order('c', 'ORD-C')]);
    const onSelectedChange = vi.fn();
    const view = render(<OrderList filters={filtersA} {...props} selected={['a']} onSelectedChange={onSelectedChange} />);
    await waitFor(() => expect(screen.getByText('ORD-C')).toBeInTheDocument());

    view.rerender(<OrderList filters={filtersA} {...props} selected={['a', 'b', 'c']} onSelectedChange={onSelectedChange} />);
    onSelectedChange.mockClear();
    fetchOrders.mockResolvedValue([order('a', 'ORD-A'), order('b', 'ORD-B')]);
    await act(async () => { window.dispatchEvent(new Event('orders:reload')); });

    await waitFor(() => expect(onSelectedChange).toHaveBeenLastCalledWith(['a', 'b']));
  });
});
