import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { Order } from '@/types/order';
import { OrderMutationError } from '@/services/orderMutations';

const updateOrderStatus = vi.fn();
const updateOrderPaymentStatus = vi.fn();
const clearOrderCache = vi.fn();
const retryPendingInlineOperation = vi.fn();
const mockToast = vi.fn();

vi.mock('@/services/orderService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/orderService')>()),
  updateOrderStatus: (...args: unknown[]) => updateOrderStatus(...args),
  updateOrderPaymentStatus: (...args: unknown[]) => updateOrderPaymentStatus(...args),
  clearOrderCache: () => clearOrderCache(),
}));

vi.mock('@/services/orderMutations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/orderMutations')>()),
  retryPendingInlineOperation: (...args: unknown[]) => retryPendingInlineOperation(...args),
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

import { useOrderInlineMutation } from '../useOrderInlineMutation';

const ORDER_ID = '12345678-1234-4123-8123-123456789abc';
const OP_KEY = `lopokao-admin-operation:${ORDER_ID}`;

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: ORDER_ID,
    orderNumber: 'ORD-261229-0001',
    revision: 3,
    isD1: true,
    can_manage: true,
    order_type: 'normal',
    lifecycle_state: 'active',
    amount_state: 'exact',
    customer: { name: '測試客戶', phone: '0912345678' },
    items: [{ product: '原味蘿蔔糕', quantity: 2, price: 250, subtotal: 500 }],
    total: 500,
    status: '訂單確認中',
    createdAt: '2026-12-29 10:00:00',
    deliveryMethod: '宅配到府',
    deliveryAddress: '新北市板橋區文化路 1 號',
    dueDate: '2026-12-30',
    deliveryTime: '上午',
    paymentMethod: '銀行轉帳',
    notes: '',
    paymentStatus: '未收費',
    ...overrides,
  };
}

beforeEach(() => {
  sessionStorage.clear();
  updateOrderStatus.mockReset();
  updateOrderPaymentStatus.mockReset();
  clearOrderCache.mockReset();
  retryPendingInlineOperation.mockReset();
  mockToast.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('useOrderInlineMutation (Phase 4B race & safety)', () => {
  it('forces full reload when write succeeds while a list GET is in flight', async () => {
    const onApplyLocalUpdate = vi.fn();
    const onForceReload = vi.fn();
    const onOrdersChange = vi.fn();
    updateOrderPaymentStatus.mockResolvedValue({ success: true, id: ORDER_ID, revision: 4 });

    const { result } = renderHook(() =>
      useOrderInlineMutation({
        batchLoading: false,
        isLoadingList: true,
        onApplyLocalUpdate,
        onForceReload,
        onOrdersChange,
      })
    );

    await act(async () => {
      await result.current.requestPaymentUpdate(makeOrder(), '已收費');
    });

    expect(onForceReload).toHaveBeenCalledTimes(1);
    expect(onApplyLocalUpdate).not.toHaveBeenCalled();
  });

  it('classifies uncertain failures strictly by sessionStorage persistence and forces reload after retry', async () => {
    const onForceReload = vi.fn();
    updateOrderPaymentStatus.mockImplementationOnce(async () => {
      sessionStorage.setItem(
        OP_KEY,
        JSON.stringify({
          operation_id: 'op-1',
          expected_revision: 3,
          fingerprint: 'fp-1',
          kind: 'payment',
          targetValue: '已收費',
        })
      );
      throw new Error('Network timeout');
    });

    const { result } = renderHook(() =>
      useOrderInlineMutation({
        batchLoading: false,
        isLoadingList: false,
        onApplyLocalUpdate: vi.fn(),
        onForceReload,
        onOrdersChange: vi.fn(),
      })
    );

    await act(async () => {
      await result.current.requestPaymentUpdate(makeOrder(), '已收費');
    });

    expect(result.current.getUnresolvedState(ORDER_ID)).toMatchObject({
      unresolved: true,
      canRetry: true,
      kind: 'payment',
      targetValue: '已收費',
    });

    // 結果待確認期間阻擋新寫入
    await act(async () => {
      await result.current.requestPaymentUpdate(makeOrder(), '待轉帳');
    });
    expect(updateOrderPaymentStatus).toHaveBeenCalledTimes(1);

    // 重新確認結果成功後清除紀錄並強制重載
    retryPendingInlineOperation.mockImplementationOnce(async () => {
      sessionStorage.removeItem(OP_KEY);
      return { success: true, id: ORDER_ID, revision: 4, reused: true };
    });

    await act(async () => {
      await result.current.retryUnresolved(makeOrder());
    });

    expect(retryPendingInlineOperation).toHaveBeenCalledWith(ORDER_ID, 3);
    expect(clearOrderCache).toHaveBeenCalledTimes(1);
    expect(onForceReload).toHaveBeenCalledTimes(1);
    expect(result.current.getUnresolvedState(ORDER_ID).unresolved).toBe(false);
  });

  it('treats STALE_ORDER and ADMIN_LIMIT_UNAVAILABLE (no stored record) as definite rejections, not unresolved', async () => {
    updateOrderPaymentStatus
      .mockRejectedValueOnce(new OrderMutationError('版本已過期', 'STALE_ORDER'))
      .mockRejectedValueOnce(new OrderMutationError('限流器暫時不可用', 'ADMIN_LIMIT_UNAVAILABLE'));

    const { result } = renderHook(() =>
      useOrderInlineMutation({
        batchLoading: false,
        isLoadingList: false,
        onApplyLocalUpdate: vi.fn(),
        onForceReload: vi.fn(),
        onOrdersChange: vi.fn(),
      })
    );

    await act(async () => {
      await result.current.requestPaymentUpdate(makeOrder(), '已收費');
    });
    expect(result.current.getUnresolvedState(ORDER_ID).unresolved).toBe(false);
    expect(result.current.notices).toHaveLength(1);
    expect(result.current.notices[0].kind).toBe('stale');

    await act(async () => {
      await result.current.requestPaymentUpdate(makeOrder(), '待轉帳');
    });
    expect(result.current.getUnresolvedState(ORDER_ID).unresolved).toBe(false);
  });

  it('prevents double-click duplicate requests and blocks writes while batchLoading is true', async () => {
    let resolveFirst!: (val: unknown) => void;
    updateOrderPaymentStatus.mockImplementation(
      () => new Promise((resolve) => { resolveFirst = resolve; })
    );

    const { result, rerender } = renderHook(
      ({ batchLoading }) =>
        useOrderInlineMutation({
          batchLoading,
          isLoadingList: false,
          onApplyLocalUpdate: vi.fn(),
          onForceReload: vi.fn(),
          onOrdersChange: vi.fn(),
        }),
      { initialProps: { batchLoading: false } }
    );

    act(() => {
      void result.current.requestPaymentUpdate(makeOrder(), '已收費');
      void result.current.requestPaymentUpdate(makeOrder(), '待轉帳');
    });
    expect(updateOrderPaymentStatus).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirst({ success: true, id: ORDER_ID, revision: 4 });
    });

    rerender({ batchLoading: true });
    await act(async () => {
      await result.current.requestPaymentUpdate(makeOrder(), '特殊');
    });
    expect(updateOrderPaymentStatus).toHaveBeenCalledTimes(1);
  });

  it('requires confirmation with irreversible warning for cancel, pushes persistent warning banner, and debounces onOrdersChange', async () => {
    vi.useFakeTimers();
    const onOrdersChange = vi.fn();
    updateOrderStatus.mockResolvedValue({
      success: true,
      id: ORDER_ID,
      revision: 4,
      warning: '此歷史單曾未扣庫存，請人工盤點確認',
    });

    const Harness = () => {
      const m = useOrderInlineMutation({
        batchLoading: false,
        isLoadingList: false,
        onApplyLocalUpdate: vi.fn(),
        onForceReload: vi.fn(),
        onOrdersChange,
      });
      return (
        <div>
          <button type="button" onClick={() => m.requestStatusUpdate(makeOrder(), '取消訂單')}>
            trigger-cancel
          </button>
          <div data-testid="warning-count">{m.notices.length}</div>
          {m.notices.map((n) => (
            <button key={n.id} type="button" onClick={() => m.dismissNotice(n.id)}>
              {n.message}
            </button>
          ))}
          {m.confirmation}
        </div>
      );
    };

    render(<Harness />);
    fireEvent.click(screen.getByText('trigger-cancel'));
    expect(screen.getByText(/取消後無法恢復/)).toBeInTheDocument();
    expect(updateOrderStatus).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '確認更新' }));
    });
    expect(updateOrderStatus).toHaveBeenCalledTimes(1);
    expect(screen.getByText('此歷史單曾未扣庫存，請人工盤點確認')).toBeInTheDocument();
    expect(onOrdersChange).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onOrdersChange).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('此歷史單曾未扣庫存，請人工盤點確認'));
    expect(screen.getByTestId('warning-count')).toHaveTextContent('0');
  });

  it('does not flag in-flight write as unresolved, flushes debounced onOrdersChange on unmount, and clears only stale notices', async () => {
    vi.useFakeTimers();
    const onOrdersChange = vi.fn();
    let resolveWrite!: (val: unknown) => void;
    updateOrderPaymentStatus.mockImplementationOnce(() => {
      sessionStorage.setItem(
        OP_KEY,
        JSON.stringify({ operation_id: 'op-live', expected_revision: 3, fingerprint: 'fp', kind: 'payment', targetValue: '已收費' })
      );
      return new Promise((resolve) => { resolveWrite = resolve; });
    });

    const { result, unmount } = renderHook(() =>
      useOrderInlineMutation({
        batchLoading: false,
        isLoadingList: false,
        onApplyLocalUpdate: vi.fn(),
        onForceReload: vi.fn(),
        onOrdersChange,
      })
    );

    act(() => {
      void result.current.requestPaymentUpdate(makeOrder(), '已收費');
    });
    // 正常寫入進行中，即使 sessionStorage 已寫入紀錄也不得誤顯結果待確認
    expect(result.current.getUnresolvedState(ORDER_ID).unresolved).toBe(false);

    await act(async () => {
      sessionStorage.removeItem(OP_KEY);
      resolveWrite({ success: true, id: ORDER_ID, revision: 4, warning: '人工盤點警告' });
    });

    // 再觸發一筆 STALE_ORDER，接著 clearStaleNotices 只清 stale 保留 warning
    updateOrderPaymentStatus.mockRejectedValueOnce(new OrderMutationError('版本衝突', 'STALE_ORDER'));
    await act(async () => {
      await result.current.requestPaymentUpdate(makeOrder({ paymentStatus: '已收費' }), '待轉帳');
    });
    expect(result.current.notices.map((n) => n.kind).sort()).toEqual(['stale', 'warning']);

    act(() => {
      result.current.clearStaleNotices();
    });
    expect(result.current.notices.map((n) => n.kind)).toEqual(['warning']);

    // 卸載時待送的防抖通知會立即 flush
    expect(onOrdersChange).not.toHaveBeenCalled();
    unmount();
    expect(onOrdersChange).toHaveBeenCalledTimes(1);
  });
});
