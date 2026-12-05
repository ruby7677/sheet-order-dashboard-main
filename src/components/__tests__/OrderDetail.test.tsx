import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Order } from '@/types/order';

const deleteOrder = vi.fn();
vi.mock('@/services/orderService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/orderService')>()),
  deleteOrder: (...args: unknown[]) => deleteOrder(...args),
}));

import OrderDetail from '../OrderDetail';

const order: Order = {
  id: 'order-1', orderNumber: 'ORD-1', revision: 'a'.repeat(64), customer: { name: 'QA_CUSTOMER', phone: '0900000000' },
  items: [], total: 0, status: '訂單確認中', createdAt: '2026-12-01', deliveryMethod: '宅配到府', deliveryAddress: '',
  dueDate: '2026-12-10', deliveryTime: '', paymentMethod: '', notes: '', paymentStatus: '',
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  deleteOrder.mockReset();
});

describe('OrderDetail delete', () => {
  it('asks the list to reload instead of writing a sentinel status into it', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    deleteOrder.mockResolvedValue({ success: true, id: order.id, revision: 'b'.repeat(64) });
    const onOrderStatusUpdate = vi.fn();
    const onReload = vi.fn();
    window.addEventListener('orders:reload', onReload);

    render(<OrderDetail order={order} open onClose={vi.fn()} onOrderStatusUpdate={onOrderStatusUpdate} />);
    fireEvent.click(screen.getByRole('button', { name: /刪除訂單/ }));

    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    window.removeEventListener('orders:reload', onReload);
    expect(onOrderStatusUpdate).toHaveBeenCalledWith(order.id);
    expect(onOrderStatusUpdate.mock.calls.flat()).not.toContain('__deleted');
  });
});
