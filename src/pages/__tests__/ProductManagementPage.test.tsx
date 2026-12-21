import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ProductFormModel } from '@/components/ProductFormDialog';

const {
  mockListSettingsProducts,
  mockSaveSettingsProduct,
  mockDeleteSettingsProduct,
  mockUpdateSettingsStock,
} = vi.hoisted(() => ({
  mockListSettingsProducts: vi.fn(),
  mockSaveSettingsProduct: vi.fn(),
  mockDeleteSettingsProduct: vi.fn(),
  mockUpdateSettingsStock: vi.fn(),
}));

vi.mock('@/services/settingsApi', () => ({
  listSettingsProducts: (...args: unknown[]) => mockListSettingsProducts(...args),
  saveSettingsProduct: (...args: unknown[]) => mockSaveSettingsProduct(...args),
  deleteSettingsProduct: (...args: unknown[]) => mockDeleteSettingsProduct(...args),
  updateSettingsStock: (...args: unknown[]) => mockUpdateSettingsStock(...args),
}));

vi.mock('@/components/ProcessImagesSection', () => ({
  ProcessImagesSection: () => <div data-testid="process-images-stub" />,
}));

vi.mock('@/components/ProductImageField', () => ({
  ProductImageField: () => <div data-testid="product-image-stub" />,
}));

import ProductManagementPage from '../ProductManagementPage';

const sampleProduct: ProductFormModel = {
  id: 'prod-uuid-1',
  product_id: 'radish-classic',
  name: '古早味原味蘿蔔糕',
  price: 180,
  unit: '條',
  is_vegetarian: false,
  sort_order: 1,
  stock_quantity: 10,
  is_active: true,
  stock_status: 'in_stock',
  category: '蘿蔔糕',
};

beforeEach(() => {
  mockListSettingsProducts.mockResolvedValue({
    data: [sampleProduct],
    revision: 7,
    readOnly: false,
  });
  mockUpdateSettingsStock.mockResolvedValue({ success: true });
  mockDeleteSettingsProduct.mockResolvedValue({ success: true });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mockListSettingsProducts.mockReset();
  mockSaveSettingsProduct.mockReset();
  mockDeleteSettingsProduct.mockReset();
  mockUpdateSettingsStock.mockReset();
});

describe('ProductManagementPage', () => {
  it('renders mobile product cards and updates stock via stepper buttons', async () => {
    render(<ProductManagementPage />);

    const cardsContainer = await screen.findByLabelText('商品清單（行動卡片）');
    expect(within(cardsContainer).getByText('古早味原味蘿蔔糕')).toBeTruthy();
    expect(within(cardsContainer).getByText('NT$ 180')).toBeTruthy();
    expect(within(cardsContainer).getByText('10')).toBeTruthy();

    fireEvent.click(within(cardsContainer).getByRole('button', { name: '增加 古早味原味蘿蔔糕 庫存' }));

    await waitFor(() => {
      expect(mockUpdateSettingsStock).toHaveBeenCalledWith('prod-uuid-1', 'in_stock', 11, 7);
    });
  });

  it('requires AlertDialog confirmation before calling deleteSettingsProduct', async () => {
    render(<ProductManagementPage />);

    const cardsContainer = await screen.findByLabelText('商品清單（行動卡片）');
    // 行動卡片點「編輯」進入對話框危險區下架，避免列表滑動誤觸
    fireEvent.click(within(cardsContainer).getByRole('button', { name: '編輯 古早味原味蘿蔔糕' }));

    const editDialog = await screen.findByRole('dialog');
    fireEvent.click(within(editDialog).getByRole('button', { name: /下架商品/ }));

    const confirmDialog = await screen.findByRole('alertdialog');
    expect(within(confirmDialog).getByText('確認下架商品？')).toBeTruthy();
    expect(mockDeleteSettingsProduct).not.toHaveBeenCalled();

    // 取消後仍不可呼叫下架 API
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '取消' }));
    expect(mockDeleteSettingsProduct).not.toHaveBeenCalled();

    // 重新觸發並確認下架
    fireEvent.click(within(editDialog).getByRole('button', { name: /下架商品/ }));
    const secondConfirmDialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(secondConfirmDialog).getByRole('button', { name: '確認下架' }));

    await waitFor(() => {
      expect(mockDeleteSettingsProduct).toHaveBeenCalledWith('prod-uuid-1', 7);
    });
  });
});
