import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Order } from '@/types/order';
import type { CustomerWithStats } from '@/types/customer';
import type { DuplicateGroup } from '@/services/orderService';

const fetchCustomers = vi.fn();
const toast = vi.fn();

vi.mock('@/services/customerService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/customerService')>()),
  fetchCustomers: (...args: unknown[]) => fetchCustomers(...args),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

import BatchDeleteConfirmDialog from '../BatchDeleteConfirmDialog';
import DuplicateOrdersDialog from '../DuplicateOrdersDialog';
import CustomerControls from '../CustomerControls';
import OrderListTable from '../OrderListTable';
import CustomerList from '../CustomerList';
import { ReconcileReasonDialog } from '../ReconcileReasonDialog';

const makeOrder = (id: string, orderNumber: string, deliveryMethod: string): Order => ({
  id, orderNumber,
  customer: { name: `客戶${orderNumber}`, phone: '0912345678' },
  items: [{ product: '原味蘿蔔糕', price: 200, quantity: 2, subtotal: 400 }],
  total: 400, status: '訂單確認中', createdAt: '2026-12-01',
  deliveryMethod, deliveryAddress: '台北市信義區測試路 1 號',
  dueDate: '2026-12-10', deliveryTime: '', paymentMethod: '貨到付款', notes: '', paymentStatus: '未收費',
});

const makeCustomer = (index: number): CustomerWithStats => ({
  id: `c${index}`, name: `客戶 ${index}`,
  phone: `0912000${String(index).padStart(3, '0')}`,
  deliveryMethod: '宅配到府', address: `台北市信義區測試路 ${index} 號`,
  contactMethod: '電話', socialId: '', orderTime: '2026-12-01',
  purchaseCount: 2, purchasedItems: ['原味蘿蔔糕'], region: '台北市',
  normalizedPhone: `+886912000${String(index).padStart(3, '0')}`,
});

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  window.innerWidth = 1280;
});

afterEach(() => {
  cleanup();
  fetchCustomers.mockReset();
  toast.mockReset();
});

describe('BatchDeleteConfirmDialog', () => {
  it('renders dialog, closes on cancel when idle, and locks cancel with progress while deleting', () => {
    const onClose = vi.fn();
    const orders = [makeOrder('o1', 'ORD-01', '宅配到府')];
    const { rerender } = render(
      <BatchDeleteConfirmDialog isOpen onClose={onClose} onConfirm={vi.fn()} orders={orders} isDeleting={false} />
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <BatchDeleteConfirmDialog
        isOpen onClose={onClose} onConfirm={vi.fn()} orders={orders}
        isDeleting progress={{ done: 2, total: 5 }}
      />
    );
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled();
    expect(screen.getByText(/已處理 2 \/ 5 筆/)).toBeInTheDocument();
  });
});

describe('DuplicateOrdersDialog', () => {
  it('renders dialog, avoids double trigger on detail button click, and opens on Enter key', () => {
    const onOrderClick = vi.fn();
    const groups: DuplicateGroup[] = [{
      phone: '0912-345-678', normalizedPhone: '+886912345678', count: 2,
      orders: [
        { id: 'd1', orderNumber: 'ORD-101', customerName: '王小明', customerPhone: '0912-345-678', normalizedPhone: '+886912345678' },
        { id: 'd2', orderNumber: 'ORD-102', customerName: '王小明', customerPhone: '0912-345-678', normalizedPhone: '+886912345678' },
      ],
    }];

    render(<DuplicateOrdersDialog isOpen onClose={vi.fn()} duplicateGroups={groups} onOrderClick={onOrderClick} />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    const firstRow = screen.getByRole('button', { name: /查看詳情 ORD-101/ });
    expect(firstRow.querySelector('button, [role="button"]')).toBeNull();
    fireEvent.click(within(firstRow).getByText('查看詳情'));
    expect(onOrderClick).toHaveBeenCalledTimes(1);
    expect(onOrderClick).toHaveBeenCalledWith('d1');

    const secondRow = screen.getByText('ORD-102').closest('[role="button"]') as HTMLElement;
    fireEvent.keyDown(secondRow, { key: 'Enter' });
    expect(onOrderClick).toHaveBeenCalledTimes(2);
    expect(onOrderClick).toHaveBeenLastCalledWith('d2');
  });
});

describe('CustomerControls', () => {
  it('keeps one search field, clears individual chips and resets the controls', async () => {
    fetchCustomers.mockResolvedValue([]);
    const onChange = vi.fn();
    const onReset = vi.fn();
    const props = { onChange, onReset, total: 0, refreshTrigger: 0, onRefresh: vi.fn() };
    const view = render(<CustomerControls {...props} resetKey={0} filters={{ search: '測試', purchaseCount: '1' }} />);
    const input = screen.getByLabelText('快速搜尋客戶');
    expect(input).toHaveValue('測試');
    fireEvent.change(input, { target: { value: '範例' } });
    fireEvent.submit(input.closest('form')!);
    expect(onChange).toHaveBeenCalledWith({ search: '範例' });
    fireEvent.click(screen.getByLabelText('清除快速搜尋'));
    expect(onChange).toHaveBeenLastCalledWith({ search: '' });
    fireEvent.click(screen.getByLabelText('清除購買 1 次'));
    expect(onChange).toHaveBeenLastCalledWith({ purchaseCount: undefined });
    fireEvent.click(screen.getByText('清除全部'));
    expect(onReset).toHaveBeenCalledOnce();
    view.rerender(<CustomerControls {...props} resetKey={1} filters={{}} />);
    expect(screen.getByLabelText('快速搜尋客戶')).toHaveValue('');
    fireEvent.click(screen.getByText('篩選'));
    await waitFor(() => expect(fetchCustomers).toHaveBeenCalled());
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
  });
});

describe('OrderListTable', () => {
  it('shows short delivery badges, opens detail on Enter, and stops propagation on delete', () => {
    const orders = [makeOrder('o1', 'ORD-01', '7-11門市'), makeOrder('o2', 'ORD-02', '宅配到府')];
    const onRowClick = vi.fn();
    const onDeleteOrder = vi.fn();

    render(
      <OrderListTable
        orders={orders} allOrders={orders} loading={false} loadError="" selected={[]}
        onSelectAll={vi.fn()} onSelectOrder={vi.fn()} onRowClick={onRowClick} onDeleteOrder={onDeleteOrder}
      />
    );

    expect(screen.getByText('7-11')).toBeInTheDocument();
    expect(screen.getByText('宅配')).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('row', { name: /查看訂單 ORD-01/ }), { key: 'Enter' });
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick).toHaveBeenCalledWith(orders[0]);

    onRowClick.mockClear();
    fireEvent.click(screen.getByRole('button', { name: '刪除訂單 ORD-01' }));
    expect(onDeleteOrder).toHaveBeenCalledWith('o1');
    expect(onRowClick).not.toHaveBeenCalled();
  });
});

describe('CustomerList', () => {
  it('retries the current filters after a failed read', async () => {
    fetchCustomers.mockRejectedValueOnce(new Error('網路中斷')).mockResolvedValueOnce([]);
    const retry = vi.fn();
    const props = { filters: { search: '測試' }, onCustomerClick: vi.fn(), onCustomersChange: retry };
    const view = render(<CustomerList {...props} refreshTrigger={0} />);
    fireEvent.click(await screen.findByRole('button', { name: '立即重試' }));
    expect(retry).toHaveBeenCalledOnce();
    view.rerender(<CustomerList {...props} refreshTrigger={1} />);
    expect(await screen.findByText('無客戶資料')).toBeInTheDocument();
    expect(fetchCustomers).toHaveBeenLastCalledWith(props.filters);
  });

  it('renders shared pagination for >20 items with aria-current and opens detail on Enter', async () => {
    const customers = Array.from({ length: 25 }, (_, i) => makeCustomer(i + 1));
    fetchCustomers.mockResolvedValue(customers);
    const onCustomerClick = vi.fn();

    render(<CustomerList filters={{}} onCustomerClick={onCustomerClick} onCustomersChange={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('客戶 1')).toBeInTheDocument());

    const nav = screen.getByRole('navigation', { name: '分頁導覽' });
    expect(within(nav).getByRole('button', { name: '1' })).toHaveAttribute('aria-current', 'page');

    fireEvent.keyDown(screen.getByRole('row', { name: '查看客戶 客戶 1 詳情' }), { key: 'Enter' });
    expect(onCustomerClick).toHaveBeenCalledWith(customers[0]);
  });
});

describe('ReconcileReasonDialog', () => {
  it('shows inline validation error for fewer than 3 chars and submits trimmed reason when valid', () => {
    const onSubmit = vi.fn();
    render(
      <ReconcileReasonDialog
        open
        actionLabel="核對已寫入並完成"
        orderId="ord-999"
        onCancel={vi.fn()}
        onSubmit={onSubmit}
      />
    );

    const textarea = screen.getByLabelText('核對依據與原因（至少 3 個字）');
    fireEvent.change(textarea, { target: { value: 'ok' } });
    fireEvent.click(screen.getByRole('button', { name: '確認送出' }));
    expect(screen.getByRole('alert')).toHaveTextContent('至少輸入 3 個字');
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(textarea, { target: { value: '  已核對表單欄位無誤  ' } });
    fireEvent.click(screen.getByRole('button', { name: '確認送出' }));
    expect(onSubmit).toHaveBeenCalledWith('已核對表單欄位無誤');
  });
});
