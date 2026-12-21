import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import OrderItemEditor from '../OrderItemEditor';
import type { OrderItem } from '@/types/order';

const baseItems: OrderItem[] = [
  { product_id: 'radish', product: '原味蘿蔔糕', price: 100, quantity: 2, subtotal: 200 },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('OrderItemEditor', () => {
  it('calculates subtotal and shipping fee for delivery and becomes free at 350', () => {
    const onSave = vi.fn();
    render(
      <OrderItemEditor
        items={baseItems}
        open
        onClose={vi.fn()}
        onSave={onSave}
        deliveryMethod="宅配到府"
        inline
      />
    );

    expect(screen.getByText('商品小計').nextElementSibling?.textContent).toBe('NT$ 200');
    expect(screen.getByText('運費（滿 NT$ 350 免運）').nextElementSibling?.textContent).toBe('NT$ 100');
    expect(screen.getByText('訂單總金額').nextElementSibling?.textContent).toBe('NT$ 300');

    const increaseBtn = screen.getByRole('button', { name: '增加 原味蘿蔔糕 數量' });
    fireEvent.click(increaseBtn);
    fireEvent.click(increaseBtn);

    expect(screen.getByText('商品小計').nextElementSibling?.textContent).toBe('NT$ 400');
    expect(screen.getByText('運費（滿 NT$ 350 免運）').nextElementSibling?.textContent).toBe('免運');
    expect(screen.getByText('訂單總金額').nextElementSibling?.textContent).toBe('NT$ 400');

    fireEvent.click(screen.getByRole('button', { name: '儲存變更' }));
    expect(onSave).toHaveBeenCalledWith(
      [{ product_id: 'radish', product: '原味蘿蔔糕', price: 100, quantity: 4, subtotal: 400 }],
      400
    );
  });

  it('waives shipping fee for pickup methods regardless of subtotal', () => {
    const onSave = vi.fn();
    render(
      <OrderItemEditor
        items={[{ product_id: 'radish', product: '原味蘿蔔糕', price: 100, quantity: 1, subtotal: 100 }]}
        open
        onClose={vi.fn()}
        onSave={onSave}
        deliveryMethod="門市取貨"
        inline
      />
    );

    expect(screen.getByText('運費（門市取貨免運）').nextElementSibling?.textContent).toBe('免運');
    expect(screen.getByText('訂單總金額').nextElementSibling?.textContent).toBe('NT$ 100');

    fireEvent.click(screen.getByRole('button', { name: '儲存變更' }));
    expect(onSave).toHaveBeenCalledWith(
      [{ product_id: 'radish', product: '原味蘿蔔糕', price: 100, quantity: 1, subtotal: 100 }],
      100
    );
  });

  it('supports inline mode with back button without rendering a nested dialog', () => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    const { rerender } = render(
      <OrderItemEditor
        items={baseItems}
        open
        onClose={onClose}
        onSave={onSave}
        inline
      />
    );

    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '增加 原味蘿蔔糕 數量' }));
    fireEvent.click(screen.getByRole('button', { name: /返回詳情/ }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();

    rerender(
      <OrderItemEditor
        items={baseItems}
        open={false}
        onClose={onClose}
        onSave={onSave}
        inline
      />
    );
    expect(screen.queryByText('編輯訂單商品')).toBeNull();
  });
});
