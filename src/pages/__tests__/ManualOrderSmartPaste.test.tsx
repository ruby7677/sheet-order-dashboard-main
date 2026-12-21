import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ManualOrderPage from '../ManualOrderPage';

const mock = vi.hoisted(() => ({
  get: vi.fn(), submit: vi.fn(), retry: vi.fn(), recover: vi.fn(), pending: vi.fn(), begin: vi.fn(),
  search: vi.fn(), preload: vi.fn(), searchLocal: vi.fn(), customers: vi.fn(), orders: vi.fn(),
}));
vi.mock('@/components/AuthProvider', () => ({ useAuth: () => ({ user: { email: 'synthetic@example.com' } }) }));
vi.mock('@/services/manualOrderService', () => ({
  getManualOptions: mock.get, submitManualOrder: mock.submit, retryManualOrder: mock.retry, recoverManualDraft: mock.recover,
  hasManualPending: mock.pending, beginAnotherManualOrder: mock.begin, searchManualStores: mock.search,
  preloadManualStoreCatalog: mock.preload, searchManualStoresLocal: mock.searchLocal, findDuplicateCandidates: mock.orders,
}));
vi.mock('@/services/customerService', () => ({ fetchCustomers: mock.customers }));

const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const options = {
  products: [
    { id: 'p-radish', name: '原味蘿蔔糕', price: 250, unit: '條', stock_quantity: 20, stock_status: 'available', is_active: true },
    { id: 'p-hk', name: '台式鹹蘿蔔糕', price: 350, unit: '條', stock_quantity: 20, stock_status: 'available', is_active: true },
  ],
  revision: 1, readOnly: false,
  delivery: { delivery_period: { start_date: today, end_date: today }, delivery_rules: { home_delivery: { advance_days: 0, exclude_sunday: false }, store_pickup: { advance_days: 0, exclude_sunday: false } } },
};
const SAMPLE = ['我要訂原味蘿蔔糕2個和台式鹹蘿蔔糕1個', '12:49', '2樓', '新北市三重區和平路10巷20弄3號', '李小華小姐收', '', '0900000002', '12:50'].join('\n');

const paste = (text: string) =>
  fireEvent.paste(screen.getByLabelText('對話內容'), { clipboardData: { getData: () => text } });

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  mock.get.mockResolvedValue(options);
  mock.pending.mockReturnValue(false);
  mock.recover.mockResolvedValue(null);
  mock.preload.mockResolvedValue(true);
  mock.searchLocal.mockReturnValue(null);
  mock.customers.mockResolvedValue([]);
  mock.orders.mockResolvedValue([]);
  mock.submit.mockResolvedValue({ success: true, order_id: '12345678-1234-4123-8123-123456789abc', sms_sent: false });
});
afterEach(cleanup);

describe('手抄單智慧貼上', () => {
  it('貼上即解析並只填空白欄位；日期不自動填，焦點移到日期', async () => {
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    paste(SAMPLE);
    await waitFor(() => expect(screen.getByLabelText('客戶姓名')).toHaveValue('李小華'));
    expect(screen.getByLabelText('對話內容')).toHaveValue(SAMPLE);
    expect(screen.getByLabelText('電話')).toHaveValue('0900000002');
    expect(screen.getByLabelText('縣市')).toHaveValue('新北市');
    expect(screen.getByLabelText('區／鄉／鎮')).toHaveValue('三重區');
    expect(screen.getByLabelText('詳細地址與門牌')).toHaveValue('和平路10巷20弄3號2樓');
    expect(screen.getByLabelText('原味蘿蔔糕數量')).toHaveValue(2);
    expect(screen.getByLabelText('台式鹹蘿蔔糕數量')).toHaveValue(1);
    expect(screen.getByLabelText('到貨／取貨日期')).toHaveValue('');
    expect(screen.getAllByText('智慧貼上帶入，請確認').length).toBeGreaterThan(0);
    await waitFor(() => expect(document.activeElement?.id).toBe('manual-date'));
  });

  it('第二次貼上不覆蓋已手改的欄位與品項；收件人不同時整組暫停', async () => {
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    fireEvent.change(screen.getByLabelText('客戶姓名'), { target: { value: '手改姓名' } });
    fireEvent.change(screen.getByLabelText('原味蘿蔔糕數量'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('原味蘿蔔糕數量'), { target: { value: '0' } });
    paste(SAMPLE);
    await waitFor(() => expect(screen.getByLabelText('台式鹹蘿蔔糕數量')).toHaveValue(1));
    expect(screen.getByLabelText('客戶姓名')).toHaveValue('手改姓名');
    expect(screen.getByLabelText('原味蘿蔔糕數量')).toHaveValue(0);
    // 收件人與手改姓名不同：整組收件資料暫停，避免拼出兩個人
    expect(screen.getByLabelText('電話')).toHaveValue('');
    expect(screen.getByText(/可能不是同一人/)).toBeTruthy();
  });

  it('以解析結果覆蓋前先列出差異並確認', async () => {
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    fireEvent.change(screen.getByLabelText('客戶姓名'), { target: { value: '手改姓名' } });
    fireEvent.change(screen.getByLabelText('對話內容'), { target: { value: SAMPLE } });
    fireEvent.click(screen.getByRole('button', { name: '以解析結果覆蓋' }));
    expect(await screen.findByText('客戶姓名：手改姓名 → 李小華')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '確認覆蓋' }));
    await waitFor(() => expect(screen.getByLabelText('客戶姓名')).toHaveValue('李小華'));
  });

  it('發話者不明的收件資料需按卡片才填入', async () => {
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    paste('收件人:王小美\n0900000001');
    const button = await screen.findByRole('button', { name: '採用這組收件資料' });
    expect(screen.getByLabelText('客戶姓名')).toHaveValue('');
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByLabelText('客戶姓名')).toHaveValue('王小美'));
    expect(screen.getByLabelText('電話')).toHaveValue('0900000001');
  });

  it('待確認原單鎖定時停用智慧貼上', async () => {
    mock.pending.mockReturnValue(true);
    render(<ManualOrderPage />);
    expect(await screen.findByText('上一張手抄單結果尚待確認，暫停智慧貼上')).toBeTruthy();
    expect(screen.getByLabelText('對話內容')).toBeDisabled();
  });

  it('電話唯一命中舊客：按鈕帶入只補空白欄位', async () => {
    mock.customers.mockResolvedValue([
      { id: 'c1', name: '舊客甲', phone: '0900000001', normalizedPhone: '+886900000001', deliveryMethod: '宅配', address: '台南市永康區中華路1號', contactMethod: '電話', socialId: '', purchaseCount: 3, purchasedItems: [], region: '台南市' },
    ]);
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    paste('0900000001\n12:00');
    expect(await screen.findByText(/舊客甲／購買 3 次/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '帶入舊客資料' }));
    await waitFor(() => expect(screen.getByLabelText('客戶姓名')).toHaveValue('舊客甲'));
    expect(screen.getByLabelText('詳細地址與門牌')).toHaveValue('中華路1號');
  });

  it('舊客查詢失敗不擋流程', async () => {
    mock.customers.mockRejectedValue(new Error('network'));
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    paste('0900000001\n12:00');
    expect(await screen.findByText('舊客查詢失敗，可直接繼續填寫。')).toBeTruthy();
    expect(screen.getByLabelText('電話')).toHaveValue('0900000001');
  });

  it('建立下一張：貼上框清空、焦點回到貼上框、來源保留', async () => {
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    paste(SAMPLE);
    await waitFor(() => expect(screen.getByLabelText('客戶姓名')).toHaveValue('李小華'));
    fireEvent.change(screen.getByLabelText('訊息來源'), { target: { value: 'facebook' } });
    fireEvent.change(screen.getByLabelText('到貨／取貨日期'), { target: { value: today } });
    fireEvent.change(screen.getByLabelText('付款方式與收款狀態'), { target: { value: 'bank-unpaid' } });
    fireEvent.click(screen.getByRole('button', { name: '核對訂單內容' }));
    fireEvent.click(await screen.findByRole('button', { name: '確認建立手抄單' }));
    fireEvent.click(await screen.findByRole('button', { name: '建立下一張手抄單' }));
    await waitFor(() => expect(document.activeElement?.id).toBe('smart-paste-input'));
    expect(screen.getByLabelText('對話內容')).toHaveValue('');
    expect(screen.getByLabelText('訊息來源')).toHaveValue('facebook');
    expect(screen.queryByText('智慧貼上帶入，請確認')).toBeNull();
  });

  it('電話改掉後舊客結果立即作廢、無法帶入', async () => {
    mock.customers.mockResolvedValue([
      { id: 'c1', name: '舊客甲', phone: '0900000001', normalizedPhone: '+886900000001', deliveryMethod: '宅配', address: '台南市永康區中華路1號', contactMethod: '電話', socialId: '', purchaseCount: 3, purchasedItems: [], region: '台南市' },
    ]);
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    paste('0900000001\n12:00');
    expect(await screen.findByText(/舊客甲／購買 3 次/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('電話'), { target: { value: '0911111111' } });
    expect(screen.queryByRole('button', { name: '帶入舊客資料' })).toBeNull();
    expect(screen.getByLabelText('客戶姓名')).toHaveValue('');
  });

  it('編輯貼上文字後舊候選作廢', async () => {
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    paste('收件人:王小美\n0900000001');
    await screen.findByRole('button', { name: '採用這組收件資料' });
    fireEvent.change(screen.getByLabelText('對話內容'), { target: { value: '別的內容' } });
    expect(screen.queryByRole('button', { name: '採用這組收件資料' })).toBeNull();
  });

  it('收件卡片與已填姓名矛盾時不套用並提示', async () => {
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    fireEvent.change(screen.getByLabelText('客戶姓名'), { target: { value: '陳小姐' } });
    paste('收件人:王小美\n0900000001');
    fireEvent.click(await screen.findByRole('button', { name: '採用這組收件資料' }));
    expect(screen.getByLabelText('電話')).toHaveValue('');
    expect(await screen.findByText(/可能不是同一人/)).toBeTruthy();
  });

  it('舊客姓名與本單不同時不帶入任何資料', async () => {
    mock.customers.mockResolvedValue([
      { id: 'c1', name: '王小美', phone: '0900000001', normalizedPhone: '+886900000001', deliveryMethod: '宅配', address: '台南市永康區中華路1號', contactMethod: '電話', socialId: '', purchaseCount: 1, purchasedItems: [], region: '台南市' },
    ]);
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    fireEvent.change(screen.getByLabelText('客戶姓名'), { target: { value: '陳小雅' } });
    paste('0900000001\n12:00');
    fireEvent.click(await screen.findByRole('button', { name: '帶入舊客資料' }));
    expect(await screen.findByText(/可能是共用電話的另一人/)).toBeTruthy();
    expect(screen.getByLabelText('詳細地址與門牌')).toHaveValue('');
  });

  it('貼上空白會作廢上一段的卡片', async () => {
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    paste('收件人:王小美\n0900000001');
    await screen.findByRole('button', { name: '採用這組收件資料' });
    paste(' ');
    expect(screen.queryByRole('button', { name: '採用這組收件資料' })).toBeNull();
  });

  it('進入核對時向 Worker 檢查重複單，只提醒不阻擋', async () => {
    mock.orders.mockResolvedValue([{
      orderNumber: 'A001', customerName: '李小華',
      items: [{ product_id: 'p-radish', product: '原味蘿蔔糕', quantity: 2 }, { product_id: 'p-hk', product: '台式鹹蘿蔔糕', quantity: 1 }],
    }]);
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    paste(SAMPLE);
    await waitFor(() => expect(screen.getByLabelText('客戶姓名')).toHaveValue('李小華'));
    fireEvent.change(screen.getByLabelText('到貨／取貨日期'), { target: { value: today } });
    fireEvent.change(screen.getByLabelText('付款方式與收款狀態'), { target: { value: 'bank-unpaid' } });
    fireEvent.click(screen.getByRole('button', { name: '核對訂單內容' }));
    expect(await screen.findByText(/可能重複建單/)).toBeTruthy();
    expect(mock.orders).toHaveBeenCalledWith('+886900000002', today, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('button', { name: '確認建立手抄單' }));
    await screen.findByText('手抄單已建立');
  });

  it('訂單讀取失敗時顯示無法確認，仍可送出', async () => {
    mock.orders.mockRejectedValue(new Error('network'));
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    paste(SAMPLE);
    await waitFor(() => expect(screen.getByLabelText('客戶姓名')).toHaveValue('李小華'));
    fireEvent.change(screen.getByLabelText('到貨／取貨日期'), { target: { value: today } });
    fireEvent.change(screen.getByLabelText('付款方式與收款狀態'), { target: { value: 'bank-unpaid' } });
    fireEvent.click(screen.getByRole('button', { name: '核對訂單內容' }));
    expect(await screen.findByText(/無法確認是否重複建單/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '確認建立手抄單' })).not.toBeDisabled();
  });

  it('返回修改後再核對：只採最後一次檢查；可重新檢查', async () => {
    const dup = {
      orderNumber: 'A001', customerName: '李小華',
      items: [{ product_id: 'p-radish', product: '原味蘿蔔糕', quantity: 2 }, { product_id: 'p-hk', product: '台式鹹蘿蔔糕', quantity: 1 }],
    };
    let resolveFirst: (value: unknown[]) => void = () => {};
    mock.orders.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
    mock.orders.mockResolvedValueOnce([]);
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    paste(SAMPLE);
    await waitFor(() => expect(screen.getByLabelText('客戶姓名')).toHaveValue('李小華'));
    fireEvent.change(screen.getByLabelText('到貨／取貨日期'), { target: { value: today } });
    fireEvent.change(screen.getByLabelText('付款方式與收款狀態'), { target: { value: 'bank-unpaid' } });
    fireEvent.click(screen.getByRole('button', { name: '核對訂單內容' }));
    expect(await screen.findByText(/尚未完成檢查，仍可送出/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
    fireEvent.click(screen.getByRole('button', { name: '核對訂單內容' }));
    expect(await screen.findByText(/未發現同電話、同日期的訂單/)).toBeTruthy();
    resolveFirst([dup]); // 第一次的慢回應晚到，不得蓋掉第二次的結果
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText(/可能重複建單/)).toBeNull();
    mock.orders.mockResolvedValueOnce([dup]);
    fireEvent.click(screen.getByRole('button', { name: '重新檢查' }));
    expect(await screen.findByText(/可能重複建單/)).toBeTruthy();
  });

  it('返回修改時會中止進行中的重複單檢查請求', async () => {
    let capturedSignal: AbortSignal | undefined;
    mock.orders.mockImplementationOnce((_phone: string, _date: string, signal?: AbortSignal) => {
      capturedSignal = signal;
      return new Promise(() => {});
    });
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    paste(SAMPLE);
    await waitFor(() => expect(screen.getByLabelText('客戶姓名')).toHaveValue('李小華'));
    fireEvent.change(screen.getByLabelText('到貨／取貨日期'), { target: { value: today } });
    fireEvent.change(screen.getByLabelText('付款方式與收款狀態'), { target: { value: 'bank-unpaid' } });
    fireEvent.click(screen.getByRole('button', { name: '核對訂單內容' }));
    expect(await screen.findByText(/尚未完成檢查，仍可送出/)).toBeTruthy();
    expect(capturedSignal?.aborted).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
    expect(capturedSignal?.aborted).toBe(true);
  });

  it('非手機號碼不發請求，顯示無法比對', async () => {
    render(<ManualOrderPage />);
    await screen.findByLabelText('原味蘿蔔糕數量');
    paste(SAMPLE);
    await waitFor(() => expect(screen.getByLabelText('客戶姓名')).toHaveValue('李小華'));
    fireEvent.change(screen.getByLabelText('電話'), { target: { value: '055871234' } });
    fireEvent.change(screen.getByLabelText('到貨／取貨日期'), { target: { value: today } });
    fireEvent.change(screen.getByLabelText('付款方式與收款狀態'), { target: { value: 'bank-unpaid' } });
    fireEvent.click(screen.getByRole('button', { name: '核對訂單內容' }));
    expect(await screen.findByText(/不是手機號碼，無法比對/)).toBeTruthy();
    expect(mock.orders).not.toHaveBeenCalled();
  });
});

