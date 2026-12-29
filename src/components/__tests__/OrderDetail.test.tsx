import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Order } from '@/types/order';

const deleteOrder = vi.fn();
const updateOrderStatus = vi.fn();
vi.mock('@/services/orderService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/orderService')>()),
  deleteOrder: (...args: unknown[]) => deleteOrder(...args),
  updateOrderStatus: (...args: unknown[]) => updateOrderStatus(...args),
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
  updateOrderStatus.mockReset();
});

describe('OrderDetail delete', () => {
  it('asks the list to reload instead of writing a sentinel status into it', async () => {
    deleteOrder.mockResolvedValue({ success: true, id: order.id, revision: 'b'.repeat(64) });
    const onOrderStatusUpdate = vi.fn();
    const onReload = vi.fn();
    window.addEventListener('orders:reload', onReload);

    try {
      render(<OrderDetail order={order} open onClose={vi.fn()} onOrderStatusUpdate={onOrderStatusUpdate} />);
      fireEvent.click(screen.getByRole('button', { name: /刪除訂單/ }));

      const confirmDialog = await screen.findByRole('alertdialog');
      expect(within(confirmDialog).getByText(/確定要刪除訂單 ORD-1/)).toBeInTheDocument();

      fireEvent.click(within(confirmDialog).getByRole('button', { name: '確認刪除' }));

      await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
      expect(onOrderStatusUpdate).toHaveBeenCalledWith(order.id);
      expect(onOrderStatusUpdate.mock.calls.flat()).not.toContain('__deleted');
    } finally {
      window.removeEventListener('orders:reload', onReload);
    }
  });
});

describe('OrderDetail item action state', () => {
  const renderOrder = (overrides: Partial<Order>) =>
    render(
      <OrderDetail
        order={{ ...order, ...overrides }}
        open
        onClose={vi.fn()}
        onOrderStatusUpdate={vi.fn()}
      />
    );

  it('已確認單價但曾出貨或取消而不可編輯時，顯示反灰「編輯商品」與庫存保護提示', () => {
    renderOrder({
      can_manage: true,
      can_edit_items: false,
      historical: false,
      operation_pending: false,
      unitPricesConfirmed: true,
    });

    const editBtn = screen.getByRole('button', { name: '編輯商品' });
    expect(editBtn).toBeDisabled();
    expect(screen.queryByRole('button', { name: '確認成交單價' })).not.toBeInTheDocument();
    expect(screen.getByText('此訂單曾出貨或已取消，依庫存保護規則不可修改商品。')).toBeInTheDocument();
  });

  it('歷史訂單尚未確認單價且可管理時，顯示可點擊的「確認成交單價」', () => {
    renderOrder({
      can_manage: true,
      can_edit_items: false,
      historical: true,
      operation_pending: false,
      unitPricesConfirmed: false,
    });

    const priceBtn = screen.getByRole('button', { name: '確認成交單價' });
    expect(priceBtn).toBeEnabled();
    expect(screen.queryByText(/不可修改商品/)).not.toBeInTheDocument();
  });

  it('歷史訂單已確認單價但不可編輯時，改顯示反灰「編輯商品」避免誤觸確認單價', () => {
    renderOrder({
      can_manage: true,
      can_edit_items: false,
      historical: true,
      operation_pending: false,
      unitPricesConfirmed: true,
    });

    const editBtn = screen.getByRole('button', { name: '編輯商品' });
    expect(editBtn).toBeDisabled();
    expect(screen.queryByRole('button', { name: '確認成交單價' })).not.toBeInTheDocument();
    expect(screen.getByText('此訂單曾出貨或已取消，依庫存保護規則不可修改商品。')).toBeInTheDocument();
  });

  it('有待核對操作或正常可編輯時呈現對應狀態與提示', () => {
    const { unmount } = renderOrder({
      can_manage: true,
      can_edit_items: false,
      historical: false,
      operation_pending: true,
      unitPricesConfirmed: false,
    });

    expect(screen.getByRole('button', { name: '編輯商品' })).toBeDisabled();
    expect(screen.getByText('此訂單有待核對操作，請先完成操作核對後再編輯商品。')).toBeInTheDocument();
    unmount();

    renderOrder({
      can_manage: true,
      can_edit_items: true,
      historical: false,
      operation_pending: false,
      unitPricesConfirmed: true,
    });

    expect(screen.getByRole('button', { name: '編輯商品' })).toBeEnabled();
    expect(screen.queryByText(/不可修改商品|待核對操作/)).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '變更款項狀態' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '編輯商品' }));
    expect(screen.queryByRole('button', { name: '關閉' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '返回詳情' }));
    expect(screen.getByRole('button', { name: '編輯商品' })).toBeEnabled();
  });

  it('歷史訂單處於待核對或唯讀狀態時，按鈕顯示反灰「編輯商品」而非「確認成交單價」', () => {
    const { unmount } = renderOrder({
      can_manage: true,
      can_edit_items: false,
      historical: true,
      operation_pending: true,
      unitPricesConfirmed: false,
    });

    expect(screen.getByRole('button', { name: '編輯商品' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '確認成交單價' })).not.toBeInTheDocument();
    expect(screen.getByText('此訂單有待核對操作，請先完成操作核對後再編輯商品。')).toBeInTheDocument();
    unmount();

    renderOrder({
      can_manage: false,
      can_edit_items: false,
      historical: true,
      operation_pending: false,
      unitPricesConfirmed: false,
    });

    expect(screen.getByRole('button', { name: '編輯商品' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '確認成交單價' })).not.toBeInTheDocument();
    expect(screen.getByText('此訂單目前為唯讀狀態，暫不支援直接修改商品。')).toBeInTheDocument();
  });

  it('就地將可編輯訂單改為「已出貨」後立即鎖定商品編輯，改回「已抄單」仍維持鎖定', async () => {
    if (!HTMLElement.prototype.scrollIntoView) {
      HTMLElement.prototype.scrollIntoView = vi.fn();
    }
    updateOrderStatus
      .mockResolvedValueOnce({ success: true, id: order.id, revision: 'b'.repeat(64) })
      .mockResolvedValueOnce({ success: true, id: order.id, revision: 'c'.repeat(64) });

    renderOrder({
      status: '訂單確認中',
      can_manage: true,
      can_edit_items: true,
      historical: false,
      operation_pending: false,
      unitPricesConfirmed: true,
    });

    expect(screen.getByRole('button', { name: '編輯商品' })).toBeEnabled();

    const trigger = screen.getByRole('combobox', { name: '變更訂單狀態' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: '已出貨' }));
    expect(updateOrderStatus).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: '確認更新' }));

    await waitFor(() => expect(updateOrderStatus).toHaveBeenCalledWith(order.id, '已出貨', order.revision));
    expect(screen.getByRole('button', { name: '編輯商品' })).toBeDisabled();
    expect(screen.getByText('此訂單曾出貨或已取消，依庫存保護規則不可修改商品。')).toBeInTheDocument();

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: '已抄單' }));

    await waitFor(() => expect(updateOrderStatus).toHaveBeenCalledWith(order.id, '已抄單', 'b'.repeat(64)));
    expect(screen.getByRole('button', { name: '編輯商品' })).toBeDisabled();
    expect(screen.getByText('此訂單曾出貨或已取消，依庫存保護規則不可修改商品。')).toBeInTheDocument();
  });
});

describe('OrderDetail order id display', () => {
  it('顯示非 generated_id_ 的訂單識別碼並支援一鍵複製', async () => {
    const uuid = 'bf1a63ab-ff14-4222-aa9f-1fd34aa88dee';
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    render(
      <OrderDetail
        order={{ ...order, id: uuid }}
        open
        onClose={vi.fn()}
        onOrderStatusUpdate={vi.fn()}
      />
    );

    expect(screen.getByText('訂單識別碼：')).toBeInTheDocument();
    expect(screen.getByText(uuid)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '複製訂單識別碼' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(uuid));
  });

  it('id 以 generated_id_ 開頭時不顯示訂單識別碼', () => {
    render(
      <OrderDetail
        order={{ ...order, id: 'generated_id_12345' }}
        open
        onClose={vi.fn()}
        onOrderStatusUpdate={vi.fn()}
      />
    );

    expect(screen.queryByText('訂單識別碼：')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '複製訂單識別碼' })).not.toBeInTheDocument();
  });
});
