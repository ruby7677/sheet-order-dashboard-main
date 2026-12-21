import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import CustomerDetail from '../CustomerDetail';

const customer = {
  id: 'fixture', name: '測試', phone: '0900-000-000', deliveryMethod: '', address: '',
  contactMethod: '', socialId: '', purchaseCount: 1, purchasedItems: [], region: '',
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('opens a bottom sheet on mobile with a dial link and manual-order handoff', () => {
  vi.stubGlobal('innerWidth', 375);
  const onCreateOrder = vi.fn();
  render(<CustomerDetail customer={customer} open onClose={vi.fn()} onCreateOrder={onCreateOrder} />);
  expect(screen.getByRole('dialog')).toHaveClass('bottom-0');
  expect(screen.getByRole('link')).toHaveAttribute('href', 'tel:+886900000000');
  fireEvent.click(screen.getByRole('button', { name: '以此客戶開手抄單' }));
  expect(onCreateOrder).toHaveBeenCalledWith(customer);
});

it('keeps invalid numbers as plain text in a desktop dialog', () => {
  vi.stubGlobal('innerWidth', 1280);
  render(<CustomerDetail customer={{ ...customer, phone: '123', normalizedPhone: null }} open onClose={vi.fn()} />);
  expect(screen.getByRole('dialog')).not.toHaveClass('bottom-0');
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByText('格式待核對')).toBeTruthy();
});
