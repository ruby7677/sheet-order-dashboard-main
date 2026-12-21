import {beforeEach,afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import ManualOrderPage from '../ManualOrderPage';
const mock=vi.hoisted(()=>({get:vi.fn(),submit:vi.fn(),retry:vi.fn(),recover:vi.fn(),pending:vi.fn(),begin:vi.fn(),search:vi.fn(),preload:vi.fn(),searchLocal:vi.fn(),duplicates:vi.fn()}));
vi.mock('@/components/AuthProvider',()=>({useAuth:()=>({user:{email:'ruby7677@gmail.com'}})}));
vi.mock('@/services/manualOrderService',()=>({getManualOptions:mock.get,submitManualOrder:mock.submit,retryManualOrder:mock.retry,recoverManualDraft:mock.recover,hasManualPending:mock.pending,beginAnotherManualOrder:mock.begin,searchManualStores:mock.search,preloadManualStoreCatalog:mock.preload,searchManualStoresLocal:mock.searchLocal,findDuplicateCandidates:mock.duplicates}));
const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10),options={products:[{id:'fixture',name:'合成商品',price:100,unit:'條',stock_quantity:20,stock_status:'available',is_active:true}],revision:1,readOnly:false,delivery:{delivery_period:{start_date:today,end_date:today},delivery_rules:{home_delivery:{advance_days:0,exclude_sunday:false},store_pickup:{advance_days:0,exclude_sunday:false}}}};
beforeEach(()=>{vi.clearAllMocks();mock.get.mockResolvedValue(options);mock.pending.mockReturnValue(false);mock.recover.mockResolvedValue(null);mock.preload.mockResolvedValue(true);mock.searchLocal.mockReturnValue(null);mock.duplicates.mockResolvedValue([]);mock.submit.mockResolvedValue({success:true,order_id:'12345678-1234-4123-8123-123456789abc',sms_sent:false});});afterEach(cleanup);
async function fill(){await screen.findByLabelText('合成商品數量');fireEvent.change(screen.getByLabelText('合成商品數量'),{target:{value:'2'}});fireEvent.change(screen.getByLabelText('客戶姓名'),{target:{value:'Synthetic'}});fireEvent.change(screen.getByLabelText('電話'),{target:{value:'0900000000'}});fireEvent.change(screen.getByLabelText('配送方式'),{target:{value:'來店自取'}});fireEvent.change(screen.getByLabelText('到貨／取貨日期'),{target:{value:today}});fireEvent.change(screen.getByLabelText('付款方式與收款狀態'),{target:{value:'bank-unpaid'}});}
describe('manual form',()=>{
 it('creates self pickup without shipping or SMS and supports a clear next-order action',async()=>{
  const created=vi.fn();render(<ManualOrderPage onCreated={created}/>);await fill();fireEvent.click(screen.getByRole('button',{name:'核對訂單內容'}));expect(screen.getByText('確認這張手抄單')).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'確認建立手抄單'}));await screen.findByText('手抄單已建立');expect(mock.submit.mock.calls[0][1]).toMatchObject({deliveryMethod:'來店自取',address:'雲林縣西螺鎮中山路302-3號（戶政事務所跟西光幼稚園中間）',paymentMethod:'銀行轉帳',paymentStatus:'未收費',products:{fixture:2},shipping:0,totalAmount:200});expect(mock.submit.mock.calls[0][2]).toBe(false);expect(created).toHaveBeenCalledTimes(1);fireEvent.click(screen.getByRole('button',{name:'建立下一張手抄單'}));await waitFor(()=>expect(screen.getByLabelText('客戶姓名')).toHaveValue(''));expect(screen.getByLabelText('付款方式與收款狀態')).toHaveValue('');expect(screen.getByLabelText('合成商品數量')).toHaveValue(0);expect(mock.begin).toHaveBeenCalledTimes(1);
 });
 it('maps paid bank transfer to payment method and paid status, and uses controlled address selectors',async()=>{
  render(<ManualOrderPage/>);await screen.findByLabelText('合成商品數量');fireEvent.change(screen.getByLabelText('合成商品數量'),{target:{value:'1'}});fireEvent.change(screen.getByLabelText('客戶姓名'),{target:{value:'Synthetic'}});fireEvent.change(screen.getByLabelText('電話'),{target:{value:'0900000000'}});fireEvent.change(screen.getByLabelText('縣市'),{target:{value:'雲林縣'}});expect(screen.getByLabelText('區／鄉／鎮')).toHaveValue('');fireEvent.change(screen.getByLabelText('區／鄉／鎮'),{target:{value:'西螺鎮'}});fireEvent.change(screen.getByLabelText('詳細地址與門牌'),{target:{value:'中山路1號'}});fireEvent.change(screen.getByLabelText('到貨／取貨日期'),{target:{value:today}});fireEvent.change(screen.getByLabelText('付款方式與收款狀態'),{target:{value:'bank-paid'}});fireEvent.click(screen.getByRole('button',{name:'核對訂單內容'}));expect(screen.getByText(/銀行轉帳 · 款項已收費/)).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'確認建立手抄單'}));await screen.findByText('手抄單已建立');expect(mock.submit.mock.calls[0][1]).toMatchObject({district:'雲林縣',area:'西螺鎮',paymentMethod:'銀行轉帳',paymentStatus:'已收費'});
 });
 it('shows inline validation and sends nothing when customer data is incomplete',async()=>{
  render(<ManualOrderPage/>);await screen.findByLabelText('合成商品數量');fireEvent.click(screen.getByRole('button',{name:'核對訂單內容'}));expect(await screen.findByRole('alert')).toHaveTextContent('客戶姓名');expect(mock.submit).not.toHaveBeenCalled();
 });
 it('locks restored pending data and uses the original retry without a new price quote',async()=>{
  mock.pending.mockReturnValue(true);mock.recover.mockResolvedValue({order:{requestId:'12345678-1234-4123-8123-123456789abc',catalogRevision:1,customerName:'Synthetic',phone:'0900000000',deliveryMethod:'來店自取',district:'',area:'',address:'雲林縣西螺鎮中山路302-3號（戶政事務所跟西光幼稚園中間）',storeName:'',storeAddress:'',storeId:'',preferredDate:today,preferredTime:'不指定',contactMethod:'電話',socialAccount:'',paymentMethod:'銀行轉帳',paymentStatus:'未收費',notes:'',products:{fixture:1},totalAmount:100,shipping:0},send_sms:false});mock.get.mockResolvedValue({...options,products:[{...options.products[0],price:999}]});mock.retry.mockResolvedValue({success:true,order_id:'12345678-1234-4123-8123-123456789abc'});
  render(<ManualOrderPage/>);await waitFor(()=>expect(screen.getByLabelText('客戶姓名')).toHaveValue('Synthetic'));expect(screen.getByLabelText('客戶姓名')).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'核對原手抄單'}));await screen.findByText('手抄單已建立');expect(mock.retry).toHaveBeenCalledTimes(1);expect(mock.submit).not.toHaveBeenCalled();
 });
 it('preloads 7-11 store catalog on method selection and filters locally on input',async()=>{
  mock.searchLocal.mockReturnValue([{id:'294647',name:'安成',address:'新北市新店區安成街35號29號'}]);
  render(<ManualOrderPage/>);await screen.findByLabelText('合成商品數量');
  fireEvent.change(screen.getByLabelText('配送方式'),{target:{value:'7-11門市'}});
  await waitFor(()=>expect(mock.preload).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByLabelText('搜尋門市名稱、地址或六碼店號'),{target:{value:'294647'}});
  expect(screen.getByRole('button',{name:/安成 · 294647/})).toBeTruthy();
  expect(mock.search).not.toHaveBeenCalled();
 });
 it('increments quantity via stepper buttons and lists item details in the review summary',async()=>{
  render(<ManualOrderPage/>);await screen.findByLabelText('合成商品數量');
  const plusBtn=screen.getByRole('button',{name:'增加 合成商品 數量'});
  fireEvent.click(plusBtn);fireEvent.click(plusBtn);
  expect(screen.getByLabelText('合成商品數量')).toHaveValue(2);
  fireEvent.change(screen.getByLabelText('客戶姓名'),{target:{value:'Synthetic'}});
  fireEvent.change(screen.getByLabelText('電話'),{target:{value:'0900000000'}});
  fireEvent.change(screen.getByLabelText('配送方式'),{target:{value:'來店自取'}});
  fireEvent.change(screen.getByLabelText('到貨／取貨日期'),{target:{value:today}});
  fireEvent.change(screen.getByLabelText('付款方式與收款狀態'),{target:{value:'bank-unpaid'}});
  fireEvent.click(screen.getByRole('button',{name:'核對訂單內容'}));
  expect(screen.getByText('確認這張手抄單')).toBeTruthy();
  expect(screen.getByText('合成商品 × 2 條')).toBeTruthy();
 });
});
it('caps typed quantities at stock and allows blank editing until blur', async () => {
  render(<ManualOrderPage />);
  const quantity = await screen.findByLabelText('合成商品數量');
  fireEvent.change(quantity, { target: { value: '55' } });
  expect(quantity).toHaveValue(20);
  expect(screen.getByText(/已達上限 20/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '增加 合成商品 數量' })).toBeDisabled();
  fireEvent.change(quantity, { target: { value: '' } });
  expect(quantity).toHaveValue(null);
  expect(screen.queryByText(/已選 20 份/)).toBeNull();
  fireEvent.blur(quantity);
  expect(quantity).toHaveValue(0);
});

it('retries failed options and checks for a pending draft before allowing a new order', async () => {
  mock.get.mockRejectedValueOnce(new Error('暫時無法連線'));
  mock.pending.mockReturnValue(true);
  render(<ManualOrderPage />);
  expect(await screen.findByRole('alert')).toHaveTextContent('暫時無法連線');
  expect(screen.queryByText('設定載入中…')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '立即重試' }));
  await screen.findByLabelText('合成商品數量');
  expect(mock.recover).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(mock.submit).not.toHaveBeenCalled();
});

it('prefills only customer contact fields once and keeps edits across settings reloads', async () => {
  render(<ManualOrderPage initialCustomer={{ name: '合成客戶', phone: '+886900000000', normalizedPhone: '+886900000000' }} />);
  await screen.findByLabelText('合成商品數量');
  expect(screen.getByLabelText('客戶姓名')).toHaveValue('合成客戶');
  expect(screen.getByLabelText('電話')).toHaveValue('0900000000');
  expect(screen.getByLabelText('詳細地址與門牌')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('客戶姓名'), { target: { value: '收件人' } });
  fireEvent.click(screen.getByRole('button', { name: '重新讀取設定' }));
  await screen.findByRole('button', { name: '重新讀取設定' });
  expect(screen.getByLabelText('客戶姓名')).toHaveValue('收件人');
});

it('never mixes a selected customer with an unresolved manual order', async () => {
  mock.pending.mockReturnValue(true);
  render(<ManualOrderPage initialCustomer={{ name: '合成客戶', phone: '0900000000' }} />);
  await screen.findByText(/上一張結果尚待確認/);
  expect(screen.getByLabelText('客戶姓名')).toHaveValue('');
  expect(screen.getByLabelText('電話')).toHaveValue('');
  expect(mock.submit).not.toHaveBeenCalled();
});
