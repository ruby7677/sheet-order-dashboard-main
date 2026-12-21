import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import StatusBadge from '../StatusBadge';
import PaymentStatusBadge from '../PaymentStatusBadge';
import ThemeToggle from '../ThemeToggle';
import Dashboard from '../Dashboard';

const setThemeMock = vi.fn();
const useThemeMock = vi.fn();
const fetchOrderStatsMock = vi.fn();

vi.mock('next-themes', () => ({
  useTheme: () => useThemeMock(),
}));

vi.mock('@/services/orderService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/orderService')>()),
  fetchOrderStats: (...args: unknown[]) => fetchOrderStatsMock(...args),
}));

afterEach(() => {
  cleanup();
  setThemeMock.mockReset();
  useThemeMock.mockReset();
  fetchOrderStatsMock.mockReset();
});

describe('StatusBadge', () => {
  it('assigns distinct semantic classes to each order status', () => {
    const { container: pending } = render(<StatusBadge status="訂單確認中" />);
    const { container: processing } = render(<StatusBadge status="已抄單" />);
    const { container: completed } = render(<StatusBadge status="已出貨" />);
    const { container: canceled } = render(<StatusBadge status="取消訂單" />);

    const pendingEl = pending.firstElementChild;
    const processingEl = processing.firstElementChild;

    expect(pendingEl).toHaveClass('status-pending');
    expect(processingEl).toHaveClass('status-processing');
    expect(pendingEl?.className).not.toBe(processingEl?.className);
    expect(completed.firstElementChild).toHaveClass('status-completed');
    expect(canceled.firstElementChild).toHaveClass('status-canceled');
  });
});

describe('PaymentStatusBadge', () => {
  it.each(['未收費', '已收費', '待轉帳', '未全款', '特殊'] as const)(
    'includes dark mode classes for %s',
    (status) => {
      render(<PaymentStatusBadge status={status} />);
      const badge = screen.getByText(status);
      expect(badge.className).toContain('dark:');
    }
  );
});

describe('ThemeToggle', () => {
  it.each([
    { current: 'system', label: '主題：系統', next: 'dark' },
    { current: 'dark', label: '主題：深色', next: 'light' },
    { current: 'light', label: '主題：淺色', next: 'system' },
  ] as const)('displays $label and cycles to $next on click', ({ current, label, next }) => {
    useThemeMock.mockReturnValue({ theme: current, setTheme: setThemeMock });
    render(<ThemeToggle />);

    const button = screen.getByRole('button', { name: new RegExp(label.replace('主題：', '')) });
    expect(button).toHaveTextContent(label);
    fireEvent.click(button);
    expect(setThemeMock).toHaveBeenCalledWith(next);
  });
});

describe('Dashboard', () => {
  it('renders order overview and main products sections without hardcoded purple gradient', async () => {
    fetchOrderStatsMock.mockResolvedValue({
      total: 12,
      pending: 3,
      processing: 4,
      completed: 4,
      canceled: 1,
      unpaid: 2,
      totalAmount: 4800,
      totalRadishCake: 8,
      totalTaroCake: 5,
      totalHKRadishCake: 3,
      totaltest: 2,
    });

    const { container } = render(<Dashboard />);

    await waitFor(() => expect(screen.getByText('12')).toBeInTheDocument());
    expect(screen.getByText('訂單與收款概覽')).toBeInTheDocument();
    expect(screen.getByText('主力品項數量')).toBeInTheDocument();
    expect(container.innerHTML).not.toContain('from-purple-50');
  });
});
