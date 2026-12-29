import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Order } from '@/types/order';
import type { FilterCriteria } from '@/types/filters';
import { ORDER_WIDE_PREFS_STORAGE_KEY } from '@/hooks/useOrderWideViewPrefs';
import { WIDE_OPTIONAL_COLUMN_KEYS } from '@/utils/orderWideTable';

const fetchOrders = vi.fn();
const fetchOrdersKeysetPage = vi.fn();
const updateOrderPaymentStatus = vi.fn();
const retryPendingInlineOperation = vi.fn();
const getLastOrdersMeta = vi.fn(() => ({ isD1: true, missingDueDateCount: 0, hasMore: false, nextCursor: null }));
const mockToast = vi.fn();

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock('@/services/orderMutations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/orderMutations')>()),
  retryPendingInlineOperation: (...args: unknown[]) => retryPendingInlineOperation(...args),
}));

vi.mock('@/services/orderService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/orderService')>()),
  fetchOrders: (...args: unknown[]) => fetchOrders(...args),
  fetchOrdersKeysetPage: (...args: unknown[]) => fetchOrdersKeysetPage(...args),
  updateOrderPaymentStatus: (...args: unknown[]) => updateOrderPaymentStatus(...args),
  getLastOrdersMeta: () => getLastOrdersMeta(),
  clearOrderCache: vi.fn(),
}));

import OrderList from '../OrderList';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'o1',
    orderNumber: 'ORD-001',
    isD1: true,
    can_manage: true,
    order_type: 'normal',
    lifecycle_state: 'active',
    amount_state: 'exact',
    customer: { name: '王小明', phone: '0912345678' },
    items: [{ product: '原味蘿蔔糕', quantity: 2, price: 250, subtotal: 500 }],
    total: 500,
    status: '訂單確認中',
    createdAt: '2026-12-20 10:00:00',
    deliveryMethod: '宅配到府',
    deliveryAddress: '新北市板橋區文化路一段 1 號',
    dueDate: '2026-12-28',
    deliveryTime: '上午',
    paymentMethod: '銀行轉帳',
    notes: '',
    paymentStatus: '未收費',
    ...overrides,
  };
}

const baseFilters: FilterCriteria = {
  status: '',
  deliveryMethod: '',
  paymentStatus: '',
  search: '',
};

const baseProps = {
  onOrderClick: vi.fn(),
  onOrdersChange: vi.fn(),
  selected: [] as string[],
  onSelectedChange: vi.fn(),
};

function mockMatchMedia(isMobile: boolean) {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: isMobile ? 390 : 1366,
  });
  window.matchMedia = vi.fn().mockImplementation(() => ({
    matches: isMobile,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  mockMatchMedia(false);
  baseProps.onOrderClick.mockReset();
  baseProps.onSelectedChange.mockReset();
  updateOrderPaymentStatus.mockReset();
  retryPendingInlineOperation.mockReset();
  mockToast.mockReset();
});

afterEach(() => {
  cleanup();
  fetchOrders.mockReset();
  fetchOrdersKeysetPage.mockReset();
});

describe('OrderListWideTable (Phase 4A)', () => {
  it('shows persistent view toggle with zero selection, disables row-click, and opens detail only via order number', async () => {
    fetchOrders.mockResolvedValue([
      makeOrder({
        id: 'o1',
        orderNumber: 'ORD-001',
        customer: { name: '王小明', phone: '0912345678' },
        legacy_unparsed: true,
        raw_items_summary: '特製禮盒兩份',
        amount_state: 'unknown',
        total: 8888,
      }),
    ]);

    render(<OrderList filters={baseFilters} {...baseProps} />);
    await waitFor(() => expect(screen.getByText('ORD-001')).toBeInTheDocument());

    // 未勾選任何訂單即可看到常駐切換鈕
    const wideBtn = screen.getByRole('button', { name: '試算表寬表' });
    fireEvent.click(wideBtn);

    const region = await screen.findByRole('region', { name: '訂單寬表檢視' });
    expect(region).toBeInTheDocument();

    // 驗證 legacy_unparsed 顯示原摘要、amount_state=unknown 顯示金額不明且不顯示 8888
    expect(within(region).getByText('特製禮盒兩份')).toBeInTheDocument();
    expect(within(region).getByText('需人工核對')).toBeInTheDocument();
    expect(within(region).getByText('金額不明')).toBeInTheDocument();
    expect(within(region).queryByText(/8,888|8888/)).not.toBeInTheDocument();

    // 點擊姓名／電話儲存格不會開啟詳情
    fireEvent.click(within(region).getByText('王小明'));
    fireEvent.click(within(region).getByText('0912345678'));
    expect(baseProps.onOrderClick).not.toHaveBeenCalled();

    // 複製鈕含訂單編號 aria-label
    expect(screen.getByRole('button', { name: '複製訂單 ORD-001 電話' })).toBeInTheDocument();

    // 僅點擊訂單編號按鈕才開啟詳情
    fireEvent.click(screen.getByRole('button', { name: '查看訂單 ORD-001 詳情' }));
    expect(baseProps.onOrderClick).toHaveBeenCalledTimes(1);
  });

  it('supports aria-sort header sorting in active mode and disables sorting in archived mode', async () => {
    window.localStorage.setItem(
      ORDER_WIDE_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        viewMode: 'wide',
        hiddenColumns: ['contact', 'createdAt'],
        density: 'compact',
        pageSize: 50,
      })
    );

    fetchOrders.mockResolvedValue([
      makeOrder({ id: 'o1', orderNumber: 'ORD-001', dueDate: '2026-12-30' }),
      makeOrder({ id: 'o2', orderNumber: 'ORD-002', dueDate: '2026-12-25' }),
    ]);

    const { rerender } = render(<OrderList filters={baseFilters} {...baseProps} />);
    await waitFor(() => expect(screen.getByRole('region', { name: '訂單寬表檢視' })).toBeInTheDocument());

    const dueHeaderBtn = screen.getByRole('button', { name: '到貨日／時段' });
    const dueTh = dueHeaderBtn.closest('th');
    expect(dueTh).toHaveAttribute('aria-sort', 'none');

    fireEvent.click(dueHeaderBtn);
    expect(dueTh).toHaveAttribute('aria-sort', 'ascending');

    const rows = screen.getAllByRole('row');
    // rows[0] = thead, rows[1] = 第一筆資料（ORD-002 較早到貨）
    expect(within(rows[1]).getByText('ORD-002')).toBeInTheDocument();

    // 切換封存模式：停用排序並提示
    fetchOrdersKeysetPage.mockResolvedValue({
      orders: [makeOrder({ id: 'a1', orderNumber: 'ORD-ARC', lifecycle_state: 'archived' })],
      isD1: true,
      hasMore: false,
      nextCursor: null,
      missingDueDateCount: 0,
    });
    rerender(<OrderList filters={{ ...baseFilters, lifecycle: 'archived' }} {...baseProps} />);
    await waitFor(() => expect(screen.getByText(/封存歷史依到貨日由新到舊分頁/)).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: '到貨日／時段' })).not.toBeInTheDocument();
  });

  it('disables "全部" pageSize when loaded orders exceed 200 and falls back to 50', async () => {
    window.localStorage.setItem(
      ORDER_WIDE_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        viewMode: 'wide',
        hiddenColumns: ['contact', 'createdAt'],
        density: 'compact',
        pageSize: 'all',
      })
    );

    const manyOrders = Array.from({ length: 205 }, (_, i) =>
      makeOrder({ id: `o-${i}`, orderNumber: `ORD-${String(i + 1).padStart(3, '0')}` })
    );
    fetchOrders.mockResolvedValue(manyOrders);

    render(<OrderList filters={baseFilters} {...baseProps} />);
    await waitFor(() => expect(screen.getByText('ORD-001')).toBeInTheDocument());

    const allBtn = screen.getByRole('button', { name: '全部' });
    expect(allBtn).toBeDisabled();
    expect(screen.getByText(/顯示 1 至 50 筆，共 205 筆/)).toBeInTheDocument();
  });

  it('keeps mobile card list on mobile viewports without overwriting desktop wide preference', async () => {
    window.localStorage.setItem(
      ORDER_WIDE_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        viewMode: 'wide',
        hiddenColumns: ['contact', 'createdAt'],
        density: 'compact',
        pageSize: 50,
      })
    );
    mockMatchMedia(true);
    fetchOrders.mockResolvedValue([makeOrder()]);

    render(<OrderList filters={baseFilters} {...baseProps} />);
    await waitFor(() => expect(screen.getByText('ORD-001')).toBeInTheDocument());

    expect(screen.queryByRole('region', { name: '訂單寬表檢視' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '試算表寬表' })).not.toBeInTheDocument();

    const stored = JSON.parse(window.localStorage.getItem(ORDER_WIDE_PREFS_STORAGE_KEY) || '{}');
    expect(stored.viewMode).toBe('wide');
  });

  it('reports merged count (not 0) after loading more archived orders', async () => {
    const onFilteredCountChange = vi.fn();
    const firstBatch = Array.from({ length: 100 }, (_, i) =>
      makeOrder({ id: `a-${i}`, orderNumber: `ORD-A-${i}`, lifecycle_state: 'archived' })
    );
    const secondBatch = Array.from({ length: 100 }, (_, i) =>
      makeOrder({ id: `b-${i}`, orderNumber: `ORD-B-${i}`, lifecycle_state: 'archived' })
    );
    fetchOrdersKeysetPage
      .mockResolvedValueOnce({ orders: firstBatch, isD1: true, hasMore: true, nextCursor: 'cur-2', missingDueDateCount: 0 })
      .mockResolvedValueOnce({ orders: secondBatch, isD1: true, hasMore: false, nextCursor: null, missingDueDateCount: 0 });

    render(
      <OrderList
        filters={{ ...baseFilters, lifecycle: 'archived' }}
        {...baseProps}
        selected={['a-0']}
        onFilteredCountChange={onFilteredCountChange}
      />
    );
    await waitFor(() => expect(onFilteredCountChange).toHaveBeenLastCalledWith(100));

    // 切到第 2 頁後再載入更多，頁碼與既有選取皆須維持不變
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(screen.getByRole('button', { name: '2' })).toHaveAttribute('aria-current', 'page');

    baseProps.onSelectedChange.mockClear();
    fireEvent.click(screen.getByRole('button', { name: '載入更多訂單' }));
    await waitFor(() => expect(onFilteredCountChange).toHaveBeenLastCalledWith(200));
    expect(onFilteredCountChange).not.toHaveBeenCalledWith(0);
    expect(screen.getByRole('button', { name: '2' })).toHaveAttribute('aria-current', 'page');
    expect(baseProps.onSelectedChange).not.toHaveBeenCalled();
  });

  it('preserves consecutive checkbox selections without stale closure and keeps row position on status update', async () => {
    window.localStorage.setItem(
      ORDER_WIDE_PREFS_STORAGE_KEY,
      JSON.stringify({ version: 1, viewMode: 'wide', hiddenColumns: ['contact', 'createdAt'], density: 'compact', pageSize: 50 })
    );
    fetchOrders.mockResolvedValue([
      makeOrder({ id: 'o1', orderNumber: 'ORD-261229-0001', status: '訂單確認中' }),
      makeOrder({ id: 'o2', orderNumber: 'ORD-261229-0002', status: '已抄單' }),
    ]);

    const onSelectedChange = vi.fn();
    let capturedUpdater: ((id: string, status?: '訂單確認中' | '已抄單' | '已出貨' | '取消訂單') => void) | null = null;
    const onOrderClick = vi.fn((_o, updater) => {
      capturedUpdater = updater;
    });

    render(
      <OrderList
        filters={baseFilters}
        {...baseProps}
        selected={[]}
        onSelectedChange={onSelectedChange}
        onOrderClick={onOrderClick}
      />
    );
    await waitFor(() => expect(screen.getByText('ORD-261229-0001')).toBeInTheDocument());

    // 同一 render cycle 連續勾選兩列皆須保留
    fireEvent.click(screen.getByRole('checkbox', { name: '選擇訂單 ORD-261229-0001' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '選擇訂單 ORD-261229-0002' }));
    expect(onSelectedChange).toHaveBeenLastCalledWith(['o1', 'o2']);

    // 依狀態排序後，修改第一列狀態仍保留於原地（不跳位）
    fireEvent.click(screen.getByRole('button', { name: '訂單狀態' }));
    fireEvent.click(screen.getByRole('button', { name: '查看訂單 ORD-261229-0001 詳情' }));
    expect(capturedUpdater).not.toBeNull();
    act(() => {
      capturedUpdater!('o1', '已出貨');
    });
    const rows = screen.getAllByRole('row');
    expect(within(rows[1]).getByText('ORD-261229-0001')).toBeInTheDocument();
  });

  it('does not falsely flag mismatched rows while switching filters or after a load failure', async () => {
    window.localStorage.setItem(
      ORDER_WIDE_PREFS_STORAGE_KEY,
      JSON.stringify({ version: 1, viewMode: 'wide', hiddenColumns: ['contact', 'createdAt'], density: 'compact', pageSize: 50 })
    );
    fetchOrders
      .mockResolvedValueOnce([makeOrder({ id: 'o1', orderNumber: 'ORD-001', status: '訂單確認中' })])
      .mockRejectedValueOnce(new Error('network error'));

    const { rerender } = render(<OrderList filters={{ ...baseFilters, status: '訂單確認中' }} {...baseProps} />);
    await waitFor(() => expect(screen.getByText('ORD-001')).toBeInTheDocument());

    rerender(<OrderList filters={{ ...baseFilters, status: '已出貨' }} {...baseProps} />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.queryByText('不符篩選')).not.toBeInTheDocument();
  });

  it('handles clipboard copy success/failure toasts, all-columns-hidden alignment, and adminNote fallback when customerNote is hidden', async () => {
    window.localStorage.setItem(
      ORDER_WIDE_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        viewMode: 'wide',
        hiddenColumns: ['customerNote', 'contact', 'createdAt'],
        density: 'compact',
        pageSize: 50,
      })
    );
    fetchOrders.mockResolvedValue([
      makeOrder({
        id: 'o1',
        orderNumber: 'ORD-001',
        source: 'sheet_import',
        customer_note: '',
        admin_note: '匯入備註內容',
      }),
    ]);

    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('blocked'));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const { unmount } = render(<OrderList filters={baseFilters} {...baseProps} />);
    await waitFor(() => expect(screen.getByText('ORD-001')).toBeInTheDocument());

    // 客戶備註欄隱藏時，內部備註應顯示原文而非「同左」
    expect(screen.getByText('匯入備註內容')).toBeInTheDocument();
    expect(screen.queryByText('同左')).not.toBeInTheDocument();

    const copyPhoneBtn = screen.getByRole('button', { name: '複製訂單 ORD-001 電話' });
    fireEvent.click(copyPhoneBtn);
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: '已複製' })));

    fireEvent.click(copyPhoneBtn);
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: '無法自動複製', variant: 'destructive' }))
    );

    unmount();

    // 隱藏全部 13 個可選欄時，thead／tbody 皆維持 4 欄對齊 tfoot
    window.localStorage.setItem(
      ORDER_WIDE_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        viewMode: 'wide',
        hiddenColumns: [...WIDE_OPTIONAL_COLUMN_KEYS],
        density: 'compact',
        pageSize: 50,
      })
    );
    fetchOrders.mockResolvedValue([makeOrder({ id: 'o1', orderNumber: 'ORD-001' })]);
    render(<OrderList filters={baseFilters} {...baseProps} />);
    await waitFor(() => expect(screen.getByText('ORD-001')).toBeInTheDocument());
    expect(screen.getAllByRole('columnheader')).toHaveLength(4);
  });

  it('shows unresolved recovery controls when status column is hidden, and on mobile viewports', async () => {
    const orderId = '12345678-1234-4123-8123-123456789abc';
    window.sessionStorage.setItem(
      `lopokao-admin-operation:${orderId}`,
      JSON.stringify({
        operation_id: 'op-1',
        expected_revision: 2,
        fingerprint: 'fp-1',
        kind: 'status',
        targetValue: '已抄單',
      })
    );
    window.localStorage.setItem(
      ORDER_WIDE_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        viewMode: 'wide',
        hiddenColumns: ['status', 'contact', 'createdAt'],
        density: 'compact',
        pageSize: 50,
      })
    );
    fetchOrders.mockResolvedValue([makeOrder({ id: orderId, orderNumber: 'ORD-261229-0001' })]);

    const { unmount } = render(<OrderList filters={baseFilters} {...baseProps} />);
    await waitFor(() => expect(screen.getByText('ORD-261229-0001')).toBeInTheDocument());
    // 狀態欄隱藏時，款項欄仍須提供結果待確認徽章與重試鈕
    expect(screen.getByText('結果待確認')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新確認訂單 ORD-261229-0001 更新結果' })).toBeInTheDocument();
    unmount();

    // 手機版亦套用待確認鎖定並提供重試入口
    mockMatchMedia(true);
    render(<OrderList filters={baseFilters} {...baseProps} />);
    await waitFor(() => expect(screen.getByText('ORD-261229-0001')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '快速變更 ORD-261229-0001 訂單狀態' })).toBeDisabled();
    expect(screen.getByText('結果待確認')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新確認訂單 ORD-261229-0001 更新結果' })).toBeInTheDocument();
  });

  it('shows unresolved recovery in standard view, retries without opening detail, and forces reload on success', async () => {
    const orderId = '12345678-1234-4123-8123-123456789abc';
    window.sessionStorage.setItem(
      `lopokao-admin-operation:${orderId}`,
      JSON.stringify({
        operation_id: 'op-std',
        expected_revision: 2,
        fingerprint: 'fp-std',
        kind: 'status',
        targetValue: '已抄單',
      })
    );
    fetchOrders.mockResolvedValue([makeOrder({ id: orderId, orderNumber: 'ORD-261229-0002', revision: 2 })]);
    retryPendingInlineOperation.mockImplementationOnce(async () => {
      window.sessionStorage.removeItem(`lopokao-admin-operation:${orderId}`);
      return { success: true, id: orderId, revision: 3, reused: true };
    });

    render(<OrderList filters={baseFilters} {...baseProps} />);
    await waitFor(() => expect(screen.getByText('ORD-261229-0002')).toBeInTheDocument());
    expect(screen.getByText('結果待確認')).toBeInTheDocument();

    const retryBtn = screen.getByRole('button', { name: '重新確認訂單 ORD-261229-0002 更新結果' });
    fireEvent.click(retryBtn);

    await waitFor(() => expect(retryPendingInlineOperation).toHaveBeenCalledWith(orderId, 2));
    expect(baseProps.onOrderClick).not.toHaveBeenCalled();
    await waitFor(() => expect(fetchOrders).toHaveBeenCalledTimes(2));
  });

  it('blocks opening detail even after switching back to standard view while inline update is in flight', async () => {
    window.localStorage.setItem(
      ORDER_WIDE_PREFS_STORAGE_KEY,
      JSON.stringify({ version: 1, viewMode: 'wide', hiddenColumns: ['contact', 'createdAt'], density: 'compact', pageSize: 50 })
    );
    let resolvePay!: (v: unknown) => void;
    updateOrderPaymentStatus.mockImplementationOnce(() => new Promise((r) => { resolvePay = r; }));
    fetchOrders.mockResolvedValue([makeOrder({ id: 'o1', orderNumber: 'ORD-001', paymentStatus: '未收費' })]);

    render(<OrderList filters={baseFilters} {...baseProps} />);
    await waitFor(() => expect(screen.getByText('ORD-001')).toBeInTheDocument());

    const payTrigger = screen.getByRole('button', { name: '變更訂單 ORD-001 款項狀態，目前為 未收費' });
    fireEvent.click(payTrigger);
    fireEvent.click(await screen.findByRole('option', { name: '已收費' }));

    // 更新中按鈕維持可聚焦（aria-disabled 而非原生 disabled）
    const busyTrigger = screen.getByRole('button', { name: '變更訂單 ORD-001 款項狀態，目前為 未收費' });
    expect(busyTrigger).toHaveAttribute('aria-disabled', 'true');
    expect(busyTrigger).not.toBeDisabled();

    // 切回標準檢視，點擊該列仍被擋下不開窗
    fireEvent.click(screen.getByRole('button', { name: '標準檢視' }));
    fireEvent.click(screen.getByLabelText('查看訂單 ORD-001，王小明'));
    expect(baseProps.onOrderClick).not.toHaveBeenCalled();

    await act(async () => {
      resolvePay({ success: true, id: 'o1', revision: 2 });
    });
  });
});
