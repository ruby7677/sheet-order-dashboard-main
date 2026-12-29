import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import OrderBatchToolbar from '../OrderBatchToolbar';
import OrderFilters from '../OrderFilters';
import AdminPageShell from '../AdminPageShell';

vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({
    user: { email: 'wave2-test@example.invalid' },
    logout: vi.fn(),
  }),
}));

beforeEach(() => {
  window.localStorage.clear();
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Wave 2 UX improvements', () => {
  it('OrderBatchToolbar mobile bar opens status Bottom Sheet and triggers status update and clear selection', async () => {
    const onUpdateStatus = vi.fn().mockResolvedValue(true);
    const onClearSelection = vi.fn();

    render(
      <OrderBatchToolbar
        selectedCount={3}
        batchLoading={false}
        onUpdateStatus={onUpdateStatus}
        onUpdatePayment={vi.fn().mockResolvedValue(true)}
        onBatchDelete={vi.fn()}
        onClearSelection={onClearSelection}
        isMobile
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '改狀態' }));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText('批次更新訂單狀態')).toBeInTheDocument();

    fireEvent.click(within(sheet).getByRole('button', { name: '已出貨' }));
    expect(onUpdateStatus).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: '確認更新' }));
    await waitFor(() => expect(onUpdateStatus).toHaveBeenCalledWith('已出貨'));

    fireEvent.click(screen.getByRole('button', { name: '取消選取' }));
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });

  it('OrderFilters hides the duplicate search input when hideSearch is true', () => {
    render(<OrderFilters onFilterChange={vi.fn()} hideSearch />);

    expect(screen.queryByLabelText('搜尋訂單')).toBeNull();
    expect(screen.queryByPlaceholderText('搜尋訂單編號、識別碼、姓名或電話')).toBeNull();
    expect(screen.getByText('配送／到貨日期區間')).toBeInTheDocument();
  });

  it('AdminPageShell exposes a skip link to #main-content and a working tablet navigation rail', () => {
    const onPageModeChange = vi.fn();
    render(
      <AdminPageShell pageMode="orders" onPageModeChange={onPageModeChange}>
        <div>主內容區</div>
      </AdminPageShell>
    );

    const skipLink = screen.getByRole('link', { name: '跳至主內容' });
    expect(skipLink).toHaveAttribute('href', '#main-content');
    expect(document.getElementById('main-content')).toBeTruthy();

    const tabletRail = screen.getByRole('complementary', { name: '平板快速導覽' });
    expect(tabletRail).toBeInTheDocument();

    fireEvent.click(within(tabletRail).getByRole('button', { name: '客戶' }));
    expect(onPageModeChange).toHaveBeenCalledWith('customers');

    fireEvent.click(within(tabletRail).getByRole('button', { name: '商品' }));
    expect(onPageModeChange).toHaveBeenLastCalledWith('products');
  });
});
