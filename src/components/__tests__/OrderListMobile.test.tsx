import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Order } from '@/types/order';

const mockUpdateOrderStatus = vi.fn();
const mockUpdateOrderPaymentStatus = vi.fn();

vi.mock('@/services/orderService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/orderService')>()),
  updateOrderStatus: (...args: unknown[]) => mockUpdateOrderStatus(...args),
  updateOrderPaymentStatus: (...args: unknown[]) => mockUpdateOrderPaymentStatus(...args),
}));

import OrderListMobile from '../OrderListMobile';

const makeOrder = (overrides: Partial<Order> = {}): Order => ({
  id: 'order-1',
  orderNumber: 'ORD-001',
  revision: 'rev-1',
  customer: { name: '王小明', phone: '0912-345-678' },
  items: [{ product_id: 'radish', product: '原味蘿蔔糕', price: 150, quantity: 2, subtotal: 300 }],
  total: 400,
  status: '訂單確認中',
  createdAt: '2026-12-01',
  deliveryMethod: '7-11冷凍交貨便',
  deliveryAddress: '西螺門市',
  dueDate: '2026-12-10',
  deliveryTime: '上午',
  paymentMethod: '銀行轉帳',
  notes: '請於中午前聯繫收件人',
  paymentStatus: '未收費',
  ...overrides,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mockUpdateOrderStatus.mockReset();
  mockUpdateOrderPaymentStatus.mockReset();
});

describe('OrderListMobile', () => {
  it('renders delivery badge, single-line notes, tel link, and omits card delete button', () => {
    const orders = [
      makeOrder(),
      makeOrder({
        id: 'order-2',
        orderNumber: 'ORD-002',
        deliveryMethod: '宅配到府',
        notes: '',
      }),
      makeOrder({
        id: 'order-3',
        orderNumber: 'ORD-003',
        deliveryMethod: '來店自取',
        notes: '',
      }),
    ];

    render(
      <OrderListMobile
        allOrders={orders}
        loading={false}
        selected={[]}
        onToggleSelect={vi.fn()}
        onSelectAll={vi.fn()}
        onOrderClick={vi.fn()}
        updateOrderInList={vi.fn()}
      />
    );

    expect(screen.getByText('7-11')).toBeTruthy();
    expect(screen.getByText('宅配')).toBeTruthy();
    expect(screen.getByText('自取')).toBeTruthy();
    expect(screen.getByText('請於中午前聯繫收件人')).toBeTruthy();

    const telLinks = screen.getAllByRole('link', { name: '0912-345-678' });
    expect(telLinks[0].getAttribute('href')).toBe('tel:0912345678');

    expect(screen.queryByRole('button', { name: /刪除/ })).toBeNull();
  });

  it('updates order status and payment status inline via bottom sheet', async () => {
    mockUpdateOrderStatus.mockResolvedValue({ success: true, revision: 'rev-2' });
    mockUpdateOrderPaymentStatus.mockResolvedValue({ success: true, revision: 'rev-3' });
    const updateOrderInList = vi.fn();
    const onOrdersChange = vi.fn();
    const onOrderClick = vi.fn();

    render(
      <OrderListMobile
        allOrders={[makeOrder()]}
        loading={false}
        selected={[]}
        onToggleSelect={vi.fn()}
        onSelectAll={vi.fn()}
        onOrderClick={onOrderClick}
        onOrdersChange={onOrdersChange}
        updateOrderInList={updateOrderInList}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '快速變更 ORD-001 訂單狀態' }));
    expect(onOrderClick).not.toHaveBeenCalled();

    const statusSheet = await screen.findByRole('dialog');
    expect(within(statusSheet).getByText('快速切換訂單狀態')).toBeTruthy();
    fireEvent.click(within(statusSheet).getByRole('button', { name: '已出貨' }));
    expect(mockUpdateOrderStatus).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: '確認更新' }));

    await waitFor(() => {
      expect(mockUpdateOrderStatus).toHaveBeenCalledWith('order-1', '已出貨', 'rev-1');
    });
    expect(updateOrderInList).toHaveBeenCalledWith('order-1', '已出貨', undefined, undefined, undefined, 'rev-2');
    expect(onOrdersChange).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '快速變更 ORD-001 款項狀態' }));
    const paymentSheet = await screen.findByRole('dialog');
    expect(within(paymentSheet).getByText('快速切換款項狀態')).toBeTruthy();
    fireEvent.click(within(paymentSheet).getByRole('button', { name: '已收費' }));

    await waitFor(() => {
      expect(mockUpdateOrderPaymentStatus).toHaveBeenCalledWith('order-1', '已收費', 'rev-1');
    });
    expect(updateOrderInList).toHaveBeenCalledWith('order-1', undefined, '已收費', undefined, undefined, 'rev-3');
    expect(onOrdersChange).toHaveBeenCalledTimes(2);
  });
});
