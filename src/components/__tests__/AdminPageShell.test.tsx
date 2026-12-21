import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import AdminPageShell from '../AdminPageShell';
import { PAGE_TITLES } from '@/lib/adminNav';

vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({
    user: { email: 'shell-test@example.invalid' },
    logout: vi.fn(),
  }),
}));

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('AdminPageShell', () => {
  it('renders current page title, badge count, header actions and a single mobile menu trigger', () => {
    render(
      <AdminPageShell
        pageMode="products"
        onPageModeChange={vi.fn()}
        headerBadgeCount={12}
        mobileHeaderActions={<button type="button">重新整理</button>}
      >
        <div>內容區</div>
      </AdminPageShell>
    );

    const header = screen.getByRole('banner');
    expect(within(header).getByText(PAGE_TITLES.products)).toBeTruthy();
    expect(within(header).getByText('12')).toBeTruthy();
    expect(within(header).getByRole('button', { name: '重新整理' })).toBeTruthy();

    // ModernSidebar 內建按鈕已隱藏，畫面上僅保留頂部列 1 個開啟選單鈕
    expect(screen.getAllByRole('button', { name: '開啟選單' })).toHaveLength(1);
    expect(screen.getByText('內容區')).toBeTruthy();
  });

  it('switches modes via the 5-slot bottom navigation and opens drawer via 更多', async () => {
    const onPageModeChange = vi.fn();
    render(
      <AdminPageShell pageMode="orders" onPageModeChange={onPageModeChange}>
        <div>訂單頁</div>
      </AdminPageShell>
    );

    const bottomNav = screen.getByRole('navigation', { name: '底部快速導覽' });
    const buttons = within(bottomNav).getAllByRole('button');
    expect(buttons).toHaveLength(5);

    expect(within(bottomNav).getByRole('button', { name: '訂單' }).getAttribute('aria-current')).toBe('page');

    fireEvent.click(within(bottomNav).getByRole('button', { name: '手抄單' }));
    expect(onPageModeChange).toHaveBeenLastCalledWith('manual');

    fireEvent.click(within(bottomNav).getByRole('button', { name: '商品' }));
    expect(onPageModeChange).toHaveBeenLastCalledWith('products');

    fireEvent.click(within(bottomNav).getByRole('button', { name: '對帳' }));
    expect(onPageModeChange).toHaveBeenLastCalledWith('operations');

    fireEvent.click(within(bottomNav).getByRole('button', { name: '更多功能選單' }));
    const drawer = await screen.findByRole('dialog');
    fireEvent.click(within(drawer).getByRole('button', { name: /客戶資料/ }));
    expect(onPageModeChange).toHaveBeenLastCalledWith('customers');
  });

  it('hides bottom navigation when hideBottomNav is true', () => {
    render(
      <AdminPageShell pageMode="orders" onPageModeChange={vi.fn()} hideBottomNav>
        <div>批次選取中</div>
      </AdminPageShell>
    );

    expect(screen.queryByRole('navigation', { name: '底部快速導覽' })).toBeNull();
  });
});
