import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ModernSidebar from '../ModernSidebar';

const { mockLogout } = vi.hoisted(() => ({ mockLogout: vi.fn() }));

vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({
    user: { email: 'sidebar-test@example.invalid' },
    logout: mockLogout,
  }),
}));

const defaultProps = {
  pageMode: 'orders' as const,
  onPageModeChange: vi.fn(),
  orderStats: { total: 12345678 },
  customerStats: { total: 54321 },
};

beforeEach(() => {
  mockLogout.mockClear();
  window.localStorage.clear();
  defaultProps.onPageModeChange.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ModernSidebar', () => {
  it('removes the static system-health card and keeps account/logout controls', () => {
    render(<ModernSidebar {...defaultProps} />);

    expect(screen.queryByText('系統狀態')).toBeNull();
    expect(screen.queryByText('運行正常')).toBeNull();
    expect(screen.getByText('蘿蔔糕訂單系統')).toBeTruthy();
    expect(screen.getByText('sidebar-test@example.invalid')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '登出管理後台' }));
    expect(mockLogout).toHaveBeenCalledTimes(1);
  });

  it('groups navigation items into 日常作業 and 店務設定', () => {
    render(<ModernSidebar {...defaultProps} />);

    const nav = screen.getByRole('navigation', { name: '主選單' });
    expect(within(nav).getByText('日常作業')).toBeTruthy();
    expect(within(nav).getByText('店務設定')).toBeTruthy();

    const dailySection = within(nav).getByText('日常作業').parentElement as HTMLElement;
    for (const label of ['訂單管理', '手抄單', '待辦對帳', '客戶資料']) {
      expect(within(dailySection).getByText(label)).toBeTruthy();
    }

    const settingsSection = within(nav).getByText('店務設定').parentElement as HTMLElement;
    for (const label of ['商品設定', '到貨日期設定', '7-11 門市']) {
      expect(within(settingsSection).getByText(label)).toBeTruthy();
    }
  });

  it('keeps the fixed mobile trigger always focusable without auto-hide and renders a single title in drawer', async () => {
    render(<ModernSidebar {...defaultProps} />);

    const trigger = screen.getByRole('button', { name: '開啟選單' });
    expect(trigger.hasAttribute('tabindex')).toBe(false);
    expect(trigger.hasAttribute('aria-hidden')).toBe(false);
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.className).not.toContain('opacity-0');
    expect(trigger.className).not.toContain('-translate-y-full');

    fireEvent.click(trigger);
    const mobileDialog = await screen.findByRole('dialog');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    // 抽屜採單一可見標題，不重複顯示獨立「選單」標題
    expect(within(mobileDialog).getAllByText('蘿蔔糕訂單系統')).toHaveLength(1);
    expect(within(mobileDialog).queryByText('選單')).toBeNull();
    expect(within(mobileDialog).getByText('日常作業')).toBeTruthy();
    expect(within(mobileDialog).getByText('店務設定')).toBeTruthy();
  });

  it('hides the built-in mobile trigger when hideMobileTrigger is true and respects controlled mobileOpen', async () => {
    const onMobileOpenChange = vi.fn();
    const { rerender } = render(
      <ModernSidebar
        {...defaultProps}
        hideMobileTrigger
        mobileOpen={false}
        onMobileOpenChange={onMobileOpenChange}
      />
    );

    expect(screen.queryByRole('button', { name: '開啟選單' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(
      <ModernSidebar
        {...defaultProps}
        hideMobileTrigger
        mobileOpen
        onMobileOpenChange={onMobileOpenChange}
      />
    );

    const mobileDialog = await screen.findByRole('dialog');
    fireEvent.click(within(mobileDialog).getByRole('button', { name: /商品設定/ }));
    expect(defaultProps.onPageModeChange).toHaveBeenCalledWith('products');
    expect(onMobileOpenChange).toHaveBeenCalledWith(false);
  });

  it('wraps menu labels around non-shrinking counters and shows them in mobile sheet when desktop is collapsed', async () => {
    render(<ModernSidebar {...defaultProps} />);

    fireEvent.click(screen.getByRole('button', { name: '收合側邊欄' }));
    expect(screen.queryByText('蘿蔔糕訂單系統')).toBeNull();
    expect(screen.queryByText('訂單管理')).toBeNull();
    for (const label of ['訂單管理', '客戶資料', '待辦對帳', '商品設定', '到貨日期設定']) {
      expect(screen.getByRole('button', { name: new RegExp(`^${label}`) })).toBeTruthy();
    }

    fireEvent.click(screen.getByRole('button', { name: '開啟選單' }));
    const mobileDialog = await screen.findByRole('dialog');
    expect(mobileDialog.className).toContain('flex');
    expect(mobileDialog.className).toContain('flex-col');
    const sidebarTitle = within(mobileDialog).getByText('蘿蔔糕訂單系統');
    expect(sidebarTitle).toBeTruthy();
    expect(sidebarTitle.className).toContain('whitespace-normal');
    expect(sidebarTitle.className).toContain('break-words');
    expect(sidebarTitle.parentElement?.className).toContain('min-w-0');
    expect(sidebarTitle.parentElement?.className).toContain('flex-1');
    expect(within(mobileDialog).getByText('訂單管理')).toBeTruthy();
    expect(within(mobileDialog).getByText('到貨日期設定')).toBeTruthy();
    expect(within(mobileDialog).getByText('sidebar-test@example.invalid')).toBeTruthy();

    const menuTitle = within(mobileDialog).getByText('到貨日期設定');
    for (const className of ['min-w-0', 'flex-1', 'whitespace-normal', 'break-words']) {
      expect(menuTitle.className).toContain(className);
    }
    const largeCounter = within(mobileDialog).getByText('12345678');
    expect(largeCounter.className).toContain('shrink-0');
    expect(menuTitle.className).not.toMatch(/truncate|text-ellipsis|whitespace-nowrap/);

    const mobileNavigation = within(mobileDialog).getByRole('navigation', { name: '主選單（行動版）' });
    expect(mobileNavigation.className).toContain('flex-1');
    expect(mobileNavigation.className).toContain('min-h-0');
    const sidebarLayout = mobileNavigation.firstElementChild as HTMLElement;
    expect(sidebarLayout.className).toContain('h-full');
    expect(sidebarLayout.className).toContain('min-h-0');
    const [header, scrollRegion, footer] = Array.from(sidebarLayout.children) as HTMLElement[];
    expect(header.className).toContain('shrink-0');
    expect(scrollRegion.className).toContain('overflow-y-auto');
    expect(scrollRegion.className).toContain('min-h-0');
    expect(scrollRegion.className).toContain('flex-1');
    expect(footer.className).toContain('shrink-0');
    expect(within(footer).getByRole('button', { name: '登出管理後台' })).toBeTruthy();

    fireEvent.click(within(mobileDialog).getByRole('button', { name: /到貨日期設定/ }));
    expect(defaultProps.onPageModeChange).toHaveBeenCalledWith('delivery-settings');
    await waitFor(() => expect(screen.getByRole('button', { name: '開啟選單' }).getAttribute('aria-expanded')).toBe('false'));
  });

  it('shows count badges in collapsed mode with 99+ cap, full aria-label and aria-hidden badge', () => {
    render(<ModernSidebar {...defaultProps} orderStats={{ total: 12345 }} customerStats={{ total: 7 }} />);
    fireEvent.click(screen.getByRole('button', { name: '收合側邊欄' }));

    const orders = screen.getByRole('button', { name: '訂單管理，訂單總數 12345' });
    expect(orders.getAttribute('title')).toBe('訂單管理，訂單總數 12345');
    const ordersBadge = within(orders).getByText('99+');
    expect(ordersBadge.getAttribute('aria-hidden')).toBe('true');
    expect(ordersBadge.className).toContain('absolute');
    expect(ordersBadge.className).toContain('-top-1.5');
    expect(ordersBadge.className).toContain('-right-2');
    expect(ordersBadge.className).toContain('text-[10px]');
    expect(ordersBadge.parentElement?.className).toContain('relative');

    const customers = screen.getByRole('button', { name: '客戶資料，客戶總數 7' });
    const customersBadge = within(customers).getByText('7');
    expect(customersBadge.getAttribute('aria-hidden')).toBe('true');

    // 無數量的項目不顯示徽章，aria-label 維持原標籤
    const products = screen.getByRole('button', { name: '商品設定' });
    expect(products.querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it('does not render a collapsed badge when the count is zero', () => {
    render(<ModernSidebar {...defaultProps} orderStats={{ total: 0 }} customerStats={{ total: 0 }} />);
    fireEvent.click(screen.getByRole('button', { name: '收合側邊欄' }));
    expect(screen.getByRole('button', { name: '訂單管理' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '客戶資料' })).toBeTruthy();
  });

  it('marks only the active menu button with aria-current="page"', () => {
    render(<ModernSidebar {...defaultProps} pageMode="customers" />);

    const current = screen.getAllByRole('button', { name: /客戶資料/ }).filter(b => b.getAttribute('aria-current') === 'page');
    expect(current.length).toBeGreaterThan(0);
    const orders = screen.getAllByRole('button', { name: /訂單管理/ });
    for (const button of orders) {
      expect(button.hasAttribute('aria-current')).toBe(false);
    }
  });

  it('does not nest a navigation role inside the nav landmarks and distinguishes their names', () => {
    render(<ModernSidebar {...defaultProps} />);

    expect(screen.getAllByRole('navigation', { name: '主選單' })).toHaveLength(1);
    expect(document.querySelectorAll('[role="navigation"]').length).toBe(0);
  });

  it('remembers the collapsed state in localStorage', () => {
    const { unmount } = render(<ModernSidebar {...defaultProps} />);
    expect(window.localStorage.getItem('admin-sidebar-collapsed')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: '收合側邊欄' }));
    expect(window.localStorage.getItem('admin-sidebar-collapsed')).toBe('true');
    unmount();

    render(<ModernSidebar {...defaultProps} />);
    expect(screen.getByRole('button', { name: '展開側邊欄' })).toBeTruthy();
    expect(screen.queryByText('蘿蔔糕訂單系統')).toBeNull();
  });

  it('falls back to expanded when localStorage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    render(<ModernSidebar {...defaultProps} />);
    expect(screen.getByRole('button', { name: '收合側邊欄' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '收合側邊欄' }));
    expect(screen.getByRole('button', { name: '展開側邊欄' })).toBeTruthy();
  });
});
