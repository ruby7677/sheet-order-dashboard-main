import React from 'react';
import { webcrypto } from 'node:crypto';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CheckoutCard } from '../OperationCards';
import OrderBatchToolbar from '../OrderBatchToolbar';
import OrderListTable from '../OrderListTable';
import D1ArchiveBatchDialog from '../D1ArchiveBatchDialog';
import D1CustomerDetailPanel from '../D1CustomerDetailPanel';
import SheetsMirrorBadge from '../SheetsMirrorBadge';
import HistoricalPriceSetup from '../HistoricalPriceSetup';
import { D1OrderDetailsDialog, D1OrderReshipDialog } from '../D1OrderEditDialogs';
import type { Order } from '@/types/order';

const mockFetch = vi.fn();

function jsonResp(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'Content-Type': 'application/json' }),
    json: vi.fn().mockResolvedValue(body),
  };
}

const sampleD1Order: Order = {
  id: '11111111-1111-4111-8111-111111111111',
  revision: 3,
  isD1: true,
  lifecycle_state: 'active',
  order_type: 'normal',
  amount_state: 'exact',
  subtotal_cents: 30000,
  shipping_cents: 0,
  adjustment_cents: 0,
  total_cents: 30000,
  orderNumber: 'ORD-D1-1',
  customer: { name: '林小姐', phone: 'bad-phone' },
  items: [{ product_id: 'radish', product: '原味蘿蔔糕', price: 150, quantity: 2, subtotal: 300 }],
  total: 300,
  status: '已出貨',
  createdAt: '2026-12-29 10:00:00',
  deliveryMethod: '宅配到府',
  deliveryAddress: '台北市信義區1號',
  dueDate: '2026-12-31',
  deliveryTime: '上午',
  paymentMethod: '銀行轉帳',
  paymentStatus: '已收費',
  customer_note: '原客戶備註',
  admin_note: '',
  notes: '原客戶備註',
};

beforeEach(() => {
  mockFetch.mockReset();
  sessionStorage.clear();
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('fetch', mockFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Phase 3B D1 UI components (real backend contract)', () => {
  it('enforces 10-minute wait before enabling close_missing_primary on d1_submitting CheckoutCard (P2-5, P2-17)', () => {
    const requestAction = vi.fn();
    const recentIso = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const { rerender } = render(
      <CheckoutCard
        busy={false}
        requestAction={requestAction}
        item={{
          order_id: 'aaaa1111-1111-4111-8111-111111111111',
          customer_name: '張測試',
          phone_tail: '5678',
          created_at: recentIso,
          phase: 'd1_submitting',
          customer_pending: false,
          stock_pending: false,
          sms_state: 'not_attempted',
          sms_reason: '',
          primary_present: false,
        }}
      />,
    );
    expect(screen.getByRole('button', { name: '確認未寫入並結案' })).toBeDisabled();
    expect(screen.getByText(/需等待送出滿 10 分鐘後才可結案/)).toBeInTheDocument();

    const oldIso = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    rerender(
      <CheckoutCard
        busy={false}
        requestAction={requestAction}
        item={{
          order_id: 'aaaa1111-1111-4111-8111-111111111111',
          customer_name: '張測試',
          phone_tail: '5678',
          created_at: oldIso,
          phase: 'd1_submitting',
          customer_pending: false,
          stock_pending: false,
          sms_state: 'not_attempted',
          sms_reason: '',
          primary_present: false,
        }}
      />,
    );
    const btn = screen.getByRole('button', { name: '確認未寫入並結案' });
    expect(btn).not.toBeDisabled();
    fireEvent.click(btn);
    expect(requestAction).toHaveBeenCalledWith(
      '/api/checkouts/reconcile',
      { order_id: 'aaaa1111-1111-4111-8111-111111111111', action: 'close_missing_primary' },
      'aaaa1111-1111-4111-8111-111111111111',
      '確認未寫入並結案',
    );
  });

  it('replaces physical delete buttons with archive and disables mutations in archived view (P2-10)', () => {
    const onBatchArchive = vi.fn();
    render(
      <OrderBatchToolbar
        selectedCount={2}
        batchLoading={false}
        isD1Mode
        isArchivedView
        onUpdateStatus={vi.fn(async () => true)}
        onUpdatePayment={vi.fn(async () => true)}
        onBatchDelete={vi.fn()}
        onBatchArchive={onBatchArchive}
      />,
    );
    expect(screen.queryByRole('button', { name: /批次刪除/ })).toBeNull();
    expect(screen.getByLabelText('批次訂單狀態')).toBeDisabled();

    render(
      <OrderListTable
        orders={[sampleD1Order]}
        allOrders={[sampleD1Order]}
        loading={false}
        loadError=""
        selected={[]}
        isD1Mode
        onSelectAll={vi.fn()}
        onSelectOrder={vi.fn()}
        onRowClick={vi.fn()}
        onDeleteOrder={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: /刪除訂單/ })).toBeNull();
  });

  it('handles real backend batch archive payload without already_archived_ids (P0-1)', async () => {
    // Exact backend payload from D1OrderLifecycleService.archiveOrders (NO already_archived_ids!)
    mockFetch.mockResolvedValueOnce(
      jsonResp(200, {
        success: true,
        archived_ids: [sampleD1Order.id],
        archived_count: 1,
        skipped_unshipped_ids: ['22222222-2222-4222-8222-222222222222'],
        missing_due_date_orders: [{ id: '33333333-3333-4333-8333-333333333333', order_number: 'ORD-NODATE' }],
        message: '已封存 1 筆訂單',
      }),
    );
    const onArchived = vi.fn();
    render(<D1ArchiveBatchDialog open orders={[sampleD1Order]} onClose={vi.fn()} onArchived={onArchived} />);

    fireEvent.click(screen.getByRole('button', { name: /確認封存/ }));
    await waitFor(() => {
      expect(screen.getByText(/已略過未出貨／未取消訂單/)).toBeInTheDocument();
      expect(screen.getByText(/ORD-NODATE/)).toBeInTheDocument();
    });
    expect(onArchived).toHaveBeenCalledTimes(1);
  });

  it('submits D1 total_only pricing with backend-valid items & shipping_cents (P0-2)', async () => {
    const totalOnlyOrder: Order = {
      ...sampleD1Order,
      amount_state: 'total_only',
      historical: true,
      unitPricesConfirmed: false,
      total: 400,
      total_cents: 40000,
      items: [{ product: '原味蘿蔔糕', quantity: 2, price: 0, subtotal: 0 }],
    };
    mockFetch
      .mockResolvedValueOnce(
        jsonResp(200, {
          success: true,
          data: [
            { id: 'radish', name: '原味蘿蔔糕', price: 150 },
            { id: 'taro', name: '芋頭粿', price: 200 },
          ],
        }),
      )
      .mockResolvedValueOnce(jsonResp(200, { success: true, id: totalOnlyOrder.id, revision: 4, total_cents: 40000 }));

    const onSaved = vi.fn();
    render(<HistoricalPriceSetup order={totalOnlyOrder} open onClose={vi.fn()} onSaved={onSaved} />);

    await waitFor(() => expect(screen.getByLabelText(/原味蘿蔔糕/)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/原味蘿蔔糕/), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText('原運費'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/核對依據與原因/), { target: { value: '核對原始出貨單' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: '保存已確認的單價' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(mockFetch.mock.calls[1][0]).toBe(`/api/orders/${totalOnlyOrder.id}/pricing`);
    const body = JSON.parse(mockFetch.mock.calls[1][1].body);
    expect(body).toMatchObject({
      expected_revision: 3,
      shipping_cents: 10000,
      allow_total_change: false,
      reason: '核對原始出貨單',
      items: [{ product_id: 'radish', product_name: '原味蘿蔔糕', unit_price_cents: 15000, quantity: 2 }],
    });
    expect(body.prices).toBeUndefined();
  });

  it('sends only changed fields in D1OrderDetailsDialog and preserves inputs across parent re-render (P1-3, P1-8)', async () => {
    mockFetch.mockResolvedValueOnce(jsonResp(200, { success: true, id: sampleD1Order.id, revision: 4 }));
    const onSaved = vi.fn();
    const { rerender } = render(
      <D1OrderDetailsDialog order={sampleD1Order} open onClose={vi.fn()} onSaved={onSaved} />,
    );

    fireEvent.change(screen.getByLabelText(/到貨日期/), { target: { value: '2027-01-05' } });
    // Simulate parent re-rendering with new object reference for same order
    rerender(<D1OrderDetailsDialog order={{ ...sampleD1Order }} open onClose={vi.fn()} onSaved={onSaved} />);
    expect((screen.getByLabelText(/到貨日期/) as HTMLInputElement).value).toBe('2027-01-05');

    fireEvent.click(screen.getByRole('button', { name: '儲存變更' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const patchBody = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(patchBody.due_date).toBe('2027-01-05');
    // Unchanged invalid phone MUST NOT be sent
    expect(patchBody.customer_phone).toBeUndefined();
  });

  describe('D1OrderReshipDialog idempotency and catalog loading (R1, R3)', () => {
    const storageKey = `lopokao-d1-reship:${sampleD1Order.id}`;
    const catalog = () => jsonResp(200, { success: true, data: [{ id: 'radish', name: '原味蘿蔔糕', price: 150 }] });
    const reshipBodies = () => mockFetch.mock.calls
      .filter(([url]) => String(url).endsWith('/reship'))
      .map(([, init]) => JSON.parse(init.body));
    const fillAndSubmit = async () => {
      await screen.findByLabelText('原味蘿蔔糕 補寄數量');
      fireEvent.change(screen.getByLabelText(/補寄到貨日/), { target: { value: '2027-01-06' } });
      fireEvent.change(screen.getByLabelText(/補寄原因/), { target: { value: '少寄 1 條原味' } });
      fireEvent.click(screen.getByRole('button', { name: '建立零元補寄單' }));
    };

    it('locks the form and keeps one operation_id across reopen and ADMIN_RATE_LIMITED retry', async () => {
      mockFetch
        .mockResolvedValueOnce(catalog())
        .mockRejectedValueOnce(new Error('Network timeout'))
        .mockResolvedValueOnce(catalog())
        .mockResolvedValueOnce(jsonResp(429, { success: false, code: 'ADMIN_RATE_LIMITED', message: '操作次數過多' }))
        .mockResolvedValueOnce(jsonResp(200, { success: true, id: 'reship-1', order_number: 'RS-99', revision: 1, reused: true }));
      const onCreated = vi.fn();
      const props = { order: sampleD1Order, onClose: vi.fn(), onCreated };
      const { rerender } = render(<D1OrderReshipDialog {...props} open />);
      await screen.findByLabelText('原味蘿蔔糕 補寄數量');
      expect(screen.getByLabelText(/補寄到貨日/)).toHaveValue('');
      await fillAndSubmit();

      // 結果不明：原表單立即鎖定
      const retry = await screen.findByRole('button', { name: '以原內容重試' });
      expect(retry).toBeEnabled();
      expect(screen.getByLabelText(/補寄原因/)).toBeDisabled();

      // 關閉重開：還原原 payload 並維持鎖定
      rerender(<D1OrderReshipDialog {...props} open={false} />);
      rerender(<D1OrderReshipDialog {...props} open />);
      expect(await screen.findByLabelText('原味蘿蔔糕 補寄數量')).toBeDisabled();
      expect(screen.getByLabelText(/補寄到貨日/)).toHaveValue('2027-01-06');
      expect(screen.getByLabelText(/補寄原因/)).toHaveValue('少寄 1 條原味');

      // 重試遇限速：紀錄不得清除
      fireEvent.click(screen.getByRole('button', { name: '以原內容重試' }));
      expect(await screen.findByText('操作次數過多')).toBeInTheDocument();
      expect(sessionStorage.getItem(storageKey)).not.toBeNull();

      fireEvent.click(screen.getByRole('button', { name: '以原內容重試' }));
      await waitFor(() => expect(onCreated).toHaveBeenCalledWith('RS-99'));
      const bodies = reshipBodies();
      expect(bodies).toHaveLength(3);
      expect(bodies[1]).toEqual(bodies[0]);
      expect(bodies[2]).toEqual(bodies[0]);
      expect(sessionStorage.getItem(storageKey)).toBeNull();
    });

    it('unlocks after a definitive business rejection on the first attempt only', async () => {
      mockFetch
        .mockResolvedValueOnce(catalog())
        .mockResolvedValueOnce(jsonResp(409, { success: false, code: 'CANNOT_RESHIP_CANCELLED_ORDER', message: '已取消訂單不可建立補寄單' }));
      render(<D1OrderReshipDialog order={sampleD1Order} open onClose={vi.fn()} onCreated={vi.fn()} />);
      await fillAndSubmit();
      expect(await screen.findByText('已取消訂單不可建立補寄單')).toBeInTheDocument();
      expect(screen.getByLabelText(/補寄原因/)).toBeEnabled();
      expect(sessionStorage.getItem(storageKey)).toBeNull();
    });

    it('finishes loading products when the parent passes a new order object, and disables submit until loaded', async () => {
      let resolveCatalog!: (value: unknown) => void;
      mockFetch.mockReturnValueOnce(new Promise((resolve) => { resolveCatalog = resolve; }));
      const props = { open: true, onClose: vi.fn(), onCreated: vi.fn() };
      const { rerender } = render(<D1OrderReshipDialog {...props} order={sampleD1Order} />);
      expect(screen.getByRole('button', { name: '建立零元補寄單' })).toBeDisabled();

      rerender(<D1OrderReshipDialog {...props} order={{ ...sampleD1Order }} />);
      resolveCatalog(catalog());
      expect(await screen.findByLabelText('原味蘿蔔糕 補寄數量')).toHaveValue(1);
      expect(screen.getByRole('button', { name: '建立零元補寄單' })).toBeEnabled();
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps completed batches and retries only the remaining order after batch 2 returns 409 (R2)', async () => {
    const orders = Array.from({ length: 101 }, (_, i): Order => ({
      ...sampleD1Order,
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      orderNumber: `ORD-${i}`,
    }));
    const archivedResp = (ids: string[]) => jsonResp(200, {
      success: true, archived_ids: ids, archived_count: ids.length, skipped_unshipped_ids: [], missing_due_date_orders: [],
    });
    mockFetch
      .mockResolvedValueOnce(archivedResp(orders.slice(0, 100).map((o) => o.id)))
      .mockResolvedValueOnce(jsonResp(409, { success: false, code: 'ARCHIVE_BATCH_CONFLICT', message: '版本不符' }))
      .mockResolvedValueOnce(archivedResp([orders[100].id]));
    const onArchived = vi.fn();
    const props = { open: true, onClose: vi.fn(), onArchived };
    const { rerender } = render(<D1ArchiveBatchDialog {...props} orders={orders} />);

    fireEvent.click(screen.getByRole('button', { name: '確認封存（101 筆）' }));
    expect(await screen.findByText('已封存 100 筆，其餘失敗：版本不符')).toBeInTheDocument();
    expect(onArchived).toHaveBeenCalledTimes(1);
    expect(onArchived.mock.calls[0][0].archived_ids).toHaveLength(100);

    // 父層刷新後只剩未封存訂單，且取得最新版本
    rerender(<D1ArchiveBatchDialog {...props} orders={[{ ...orders[100], revision: 4 }]} />);
    fireEvent.click(screen.getByRole('button', { name: '重試剩餘封存（1 筆）' }));
    await waitFor(() => expect(onArchived).toHaveBeenCalledTimes(2));
    expect(onArchived.mock.calls[1][0].archived_ids).toHaveLength(101);

    const bodies = mockFetch.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(bodies.map((b) => b.orders.length)).toEqual([100, 1, 1]);
    expect(bodies[2].orders).toEqual([{ id: orders[100].id, expected_revision: 4 }]);
    expect(bodies[2].operation_id).toBe(bodies[1].operation_id);
  });

  it('renders D1CustomerDetailPanel split stats and saves tags/note with expected_revision', async () => {
    mockFetch
      .mockResolvedValueOnce(
        jsonResp(200, {
          success: true,
          customer: {
            id: 'cccccccc-1111-4111-8111-111111111111',
            revision: 2,
            normalized_phone: '+886912345678',
            display_phone: '0912-345-678',
            latest_name: '林小姐',
            contact_method: 'LINE',
            social_account: 'lin_line',
            line_user_id: null,
            tags: ['熟客'],
            internal_note: '少油',
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-12-01T00:00:00.000Z',
          },
          stats: {
            verified_order_count: 3,
            legacy_order_count: 5,
            legacy_unknown_count: 1,
            reship_order_count: 1,
            exact_revenue_cents: 150000,
            aov_cents: 50000,
            last_order_at: '2026-12-20T00:00:00.000Z',
            exact_revenue_since: '2026-12-01T00:00:00.000Z',
          },
          frequent_addresses: [
            { delivery_method: '宅配到府', delivery_address: '台北市信義區1號', store_id: '', store_name: '', store_address: '', use_count: 3, last_used_at: '2026-12-20T00:00:00.000Z' },
          ],
          orders: [],
          orders_pagination: { page_size: 20, has_more: false, next_cursor: null },
        }),
      )
      .mockResolvedValueOnce(
        jsonResp(200, {
          success: true,
          customer: {
            id: 'cccccccc-1111-4111-8111-111111111111',
            revision: 3,
            normalized_phone: '+886912345678',
            display_phone: '0912-345-678',
            latest_name: '林小姐',
            contact_method: 'LINE',
            social_account: 'lin_line',
            line_user_id: null,
            tags: ['熟客', '團購主'],
            internal_note: '少油切厚',
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-12-29T00:00:00.000Z',
          },
        }),
      );

    render(<D1CustomerDetailPanel customerId="cccccccc-1111-4111-8111-111111111111" />);
    await waitFor(() => expect(screen.getByText('NT$ 1,500')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText(/客戶標籤（/), { target: { value: '熟客, 團購主' } });
    fireEvent.change(screen.getByLabelText(/長期內部備註（/), { target: { value: '少油切厚' } });
    fireEvent.click(screen.getByRole('button', { name: /儲存客戶資料/ }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    const putBody = JSON.parse(mockFetch.mock.calls[1][1].body);
    expect(putBody.expected_revision).toBe(2);
    expect(putBody.tags).toEqual(['熟客', '團購主']);
  });

  it('reads real backend lease_active field on SheetsMirrorBadge (P2-1) and hides when D1 disabled', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResp(200, {
        success: true,
        enabled: true,
        data: {
          desired_version: 5,
          synced_version: 4,
          pending: true,
          lease_active: true,
          lease_until: '2026-12-29T05:05:00.000Z',
          last_synced_at: '2026-12-29T05:00:00.000Z',
          last_row_count: 12,
          last_error: '',
          consecutive_failures: 0,
          next_retry_at: null,
        },
      }),
    );

    render(<SheetsMirrorBadge />);
    await waitFor(() => expect(screen.getByText('Sheets 同步中…')).toBeInTheDocument());

    mockFetch.mockResolvedValueOnce(
      jsonResp(503, { success: false, code: 'D1_ORDERS_NOT_ENABLED', message: '未啟用' }),
    );
    const { container } = render(<SheetsMirrorBadge />);
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(container.firstChild).toBeNull();
  });

  it('renders SheetsMirrorBadge menu variant for mobile more menu', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResp(200, {
        success: true,
        enabled: true,
        data: {
          desired_version: 2,
          synced_version: 2,
          pending: false,
          lease_active: false,
          lease_until: null,
          last_synced_at: '2026-12-29T08:41:13.000Z',
          last_row_count: 28,
          last_error: '',
          consecutive_failures: 0,
          next_retry_at: null,
        },
      }),
    );

    render(<SheetsMirrorBadge variant="menu" />);
    await waitFor(() => expect(screen.getByTestId('sheets-mirror-badge-menu')).toBeInTheDocument());
    expect(screen.getByText(/Sheets 已同步（28 筆/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /立即同步 Sheets/ })).toBeInTheDocument();
  });
});
