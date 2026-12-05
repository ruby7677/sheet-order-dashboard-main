import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Order } from '@/types/order';
import type { FilterCriteria } from '@/types/filters';

const fetchOrders = vi.fn();
const batchUpdateOrderStatus = vi.fn();
const toast = vi.fn();
vi.mock('@/services/orderService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/orderService')>()),
  fetchOrders: (...args: unknown[]) => fetchOrders(...args),
  batchUpdateOrderStatus: (...args: unknown[]) => batchUpdateOrderStatus(...args),
  clearOrderCache: vi.fn(),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

import OrderList from '../OrderList';

function order(id: string, orderNumber: string, phone = `09000000${id.padStart(2, '0').slice(-2)}`): Order {
  return {
    id, orderNumber, customer: { name: 'QA_CUSTOMER', phone }, items: [], total: 0,
    status: '訂單確認中', createdAt: '2026-12-01', deliveryMethod: '宅配到府', deliveryAddress: '',
    dueDate: '2026-12-10', deliveryTime: '', paymentMethod: '', notes: '', paymentStatus: '',
  };
}

const filtersA: FilterCriteria = { status: '已抄單', deliveryMethod: '', paymentStatus: '', search: '' };
const filtersB: FilterCriteria = { status: '已出貨', deliveryMethod: '', paymentStatus: '', search: '' };
const props = { onOrderClick: vi.fn(), onOrdersChange: vi.fn(), selected: [] as string[], onSelectedChange: vi.fn() };
const abc = [order('a', 'ORD-A'), order('b', 'ORD-B'), order('c', 'ORD-C')];

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  window.innerWidth = 1280;
});

afterEach(() => {
  cleanup();
  fetchOrders.mockReset();
  batchUpdateOrderStatus.mockReset();
  toast.mockReset();
});

async function runBatchStatus(results: { id: string; success: boolean; message: string }[]) {
  fetchOrders.mockResolvedValue(abc);
  batchUpdateOrderStatus.mockResolvedValue({
    success: true, results,
    totalDeleted: results.filter(r => r.success).length,
    totalFailed: results.filter(r => !r.success).length,
  });
  const onSelectedChange = vi.fn();
  render(<OrderList filters={filtersA} {...props} selected={['a', 'b', 'c']} onSelectedChange={onSelectedChange} />);
  await waitFor(() => expect(screen.getByText('ORD-C')).toBeInTheDocument());
  fireEvent.change(screen.getByDisplayValue('選擇訂單狀態'), { target: { value: '已出貨' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '更新狀態' })); });
  await waitFor(() => expect(toast).toHaveBeenCalled());
  return onSelectedChange;
}

describe('OrderList batch status feedback', () => {
  it('reports partial success with failed order numbers and keeps only failed orders selected', async () => {
    const onSelectedChange = await runBatchStatus([
      { id: 'a', success: true, message: '已更新' },
      { id: 'b', success: false, message: '版本衝突' },
      { id: 'c', success: true, message: '已更新' },
    ]);
    const call = toast.mock.calls.at(-1)![0];
    expect(call.title).toBe('部分成功');
    expect(call.description).toContain('ORD-B');
    expect(call.description).toContain('版本衝突');
    expect(call.variant).toBe('destructive');
    await waitFor(() => expect(onSelectedChange).toHaveBeenLastCalledWith(['b']));
  });

  it('drops failed orders that are gone after the reload from the selection', async () => {
    fetchOrders.mockResolvedValue(abc);
    batchUpdateOrderStatus.mockImplementation(async () => {
      fetchOrders.mockResolvedValue([order('a', 'ORD-A'), order('b', 'ORD-B')]);
      return { success: true, totalDeleted: 1, totalFailed: 2, results: [
        { id: 'a', success: true, message: '已更新' },
        { id: 'b', success: false, message: '版本衝突' },
        { id: 'c', success: false, message: '版本衝突' },
      ] };
    });
    const onSelectedChange = vi.fn();
    render(<OrderList filters={filtersA} {...props} selected={['a', 'b', 'c']} onSelectedChange={onSelectedChange} />);
    await waitFor(() => expect(screen.getByText('ORD-C')).toBeInTheDocument());
    fireEvent.change(screen.getByDisplayValue('選擇訂單狀態'), { target: { value: '已出貨' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '更新狀態' })); });
    await waitFor(() => expect(onSelectedChange).toHaveBeenLastCalledWith(['b']));
  });

  it('reports total failure as an error', async () => {
    await runBatchStatus(abc.map(o => ({ id: o.id, success: false, message: '版本衝突' })));
    expect(toast.mock.calls.at(-1)![0].title).toBe('錯誤');
  });

  it('keeps the selection when every order succeeds', async () => {
    const onSelectedChange = await runBatchStatus(abc.map(o => ({ id: o.id, success: true, message: '已更新' })));
    expect(toast.mock.calls.at(-1)![0].title).toBe('成功');
    expect(onSelectedChange).not.toHaveBeenCalledWith([]);
  });
});

describe('OrderList filters', () => {
  it('reports the filtered order count to the parent', async () => {
    fetchOrders.mockResolvedValue(abc);
    const onFilteredCountChange = vi.fn();
    render(<OrderList filters={filtersA} {...props} onFilteredCountChange={onFilteredCountChange} />);
    await waitFor(() => expect(onFilteredCountChange).toHaveBeenLastCalledWith(3));
  });

  it('returns to page 1 when the filters change', async () => {
    const many = Array.from({ length: 25 }, (_, i) => order(`o${i + 1}`, `ORD-${String(i + 1).padStart(2, '0')}`));
    fetchOrders.mockResolvedValue(many);
    const view = render(<OrderList filters={filtersA} {...props} />);
    await waitFor(() => expect(screen.getByText('ORD-01')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /下一頁/ }));
    expect(screen.getByText('ORD-21')).toBeInTheDocument();

    view.rerender(<OrderList filters={filtersB} {...props} />);
    await waitFor(() => expect(screen.getByText('ORD-01')).toBeInTheDocument());
    expect(screen.queryByText('ORD-21')).not.toBeInTheDocument();
  });
});

describe('OrderListMobile', () => {
  beforeEach(() => { window.innerWidth = 375; });

  it('selects every order on the current page', async () => {
    fetchOrders.mockResolvedValue(abc);
    const onSelectedChange = vi.fn();
    render(<OrderList filters={filtersA} {...props} onSelectedChange={onSelectedChange} />);
    await waitFor(() => expect(screen.getByText('ORD-A')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('checkbox', { name: '全選本頁訂單' }));
    expect(onSelectedChange).toHaveBeenLastCalledWith(['a', 'b', 'c']);
  });

  it('flags orders that share a phone number', async () => {
    fetchOrders.mockResolvedValue([order('a', 'ORD-A', '0911111111'), order('b', 'ORD-B', '0911111111'), order('c', 'ORD-C', '0922222222')]);
    render(<OrderList filters={filtersA} {...props} />);
    await waitFor(() => expect(screen.getByText('ORD-A')).toBeInTheDocument());
    expect(screen.getAllByTitle('重複電話號碼')).toHaveLength(2);
  });
});
