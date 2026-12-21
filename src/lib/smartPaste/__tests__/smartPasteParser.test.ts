import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseSmartPaste } from '../index';
import { FIXED_NOW, OPTIONS, SINGLE_PRODUCT_OPTIONS } from './fixtures';

/** 合成的客人訊息：真實 LINE 複製時，客人訊息後一定接一行沒有「已讀」的時間。 */
const parse = (text: string, options = OPTIONS) => parseSmartPaste({ text: `${text}\n10:00`, options, source: 'line' });
const parseRaw = (text: string, source: 'line' | 'facebook' | 'other' = 'line') => parseSmartPaste({ text, options: OPTIONS, source });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
});
afterEach(() => vi.useRealTimers());

describe('parseSmartPaste：合成案例', () => {
  it('1 標籤式：欄位填入、日期只列原句', () => {
    const r = parse('姓名：王小明 電話：0912-345-678 地址：台中市西屯區台灣大道三段99號 原味蘿蔔糕2條 1/25到 貨到付款');
    expect(r.fields).toMatchObject({ customerName: '王小明', phone: '0912345678', district: '臺中市', area: '西屯區', contactMethod: '電話' });
    expect(r.quantities).toEqual({ 'p-radish': 2 });
    expect(r.paymentChoice).toBe('cash-on-delivery');
    expect(r.fields.preferredDate).toBeUndefined();
    expect(r.dateMentions[0]).toMatchObject({ parsed: '2026-01-25' });
  });

  it('2 店家複誦不重複加總', () => {
    const text = ['我要兩條蘿蔔糕', '15:20', '寄雲林縣西螺鎮中山路1號', '電話 0900 000 000 明天送 貨到付款', '15:21', '阿J', '好的，兩條，明天送到，謝謝您', '已讀', '15:22'].join('\n');
    const r = parseSmartPaste({ text, options: SINGLE_PRODUCT_OPTIONS, source: 'line' });
    expect(r.quantities).toEqual({ 'p-radish': 2 });
    expect(r.fields).toMatchObject({ phone: '0900000000', district: '雲林縣', area: '西螺鎮', address: '中山路1號' });
    expect(r.fields.customerName).toBeUndefined();
    expect(r.fields.socialAccount).toBeUndefined();
    expect(r.paymentChoice).toBe('cash-on-delivery');
    expect(r.dateMentions).toEqual([{ text: '電話 0900 000 000 明天送 貨到付款' }]);
  });

  it('3 口語式：姓名只當候選；多商品時含糊數量不填', () => {
    const r = parse('我要兩條，寄雲林縣西螺鎮中山路1號，陳阿姨 0900 000 000，明天送');
    expect(r.quantities).toEqual({});
    expect(r.warnings.some((w) => w.includes('無法確定商品'))).toBe(true);
    expect(r.candidates).toContainEqual(expect.objectContaining({ field: 'customerName', value: '陳阿姨' }));
    expect(r.fields.customerName).toBeUndefined();
  });

  it('4 全形與國碼', () => {
    expect(parse('＋８８６ ９００００００００').fields.phone).toBe('0900000000');
  });

  it('5 超商＋已匯款：門市搜尋字、付款永不自動設已收費', () => {
    const r = parse('7-11西螺門市取貨，1條，已匯款', SINGLE_PRODUCT_OPTIONS);
    expect(r.fields.deliveryMethod).toBe('7-11門市');
    expect(r.storeQuery).toBe('西螺');
    expect(r.fields.storeId).toBeUndefined();
    expect(r.paymentChoice).toBe('bank-unpaid');
    expect(r.paidClaim).toContain('已匯款');
  });

  it('6 自取：不要求地址，相對日期只列原句', () => {
    const r = parse('我明天去店裡拿，3條', SINGLE_PRODUCT_OPTIONS);
    expect(r.fields.deliveryMethod).toBe('來店自取');
    expect(r.quantities).toEqual({ 'p-radish': 3 });
    expect(r.dateMentions).toEqual([{ text: '我明天去店裡拿,3條' }]);
  });

  it('8 門牌數字不誤判', () => {
    const r = parse('台南市永康區中華路二段123號4樓');
    expect(r.fields).toMatchObject({ district: '臺南市', area: '永康區', address: '中華路二段123號4樓' });
    expect(r.quantities).toEqual({});
    expect(r.fields.phone).toBeUndefined();
  });

  it('9 金額與帳號末碼不當數量', () => {
    const r = parse('已匯款，後五碼 12345，共 700 元，原味蘿蔔糕 2 條');
    expect(r.quantities).toEqual({ 'p-radish': 2 });
    expect(r.amountMentions.map((a) => a.amount)).toContain(700);
    expect(r.fields.phone).toBeUndefined();
  });

  it('10 多支電話不自動選', () => {
    const r = parse('0911111111\n0922222222');
    expect(r.fields.phone).toBeUndefined();
    expect(r.phoneCandidates).toEqual(['0911111111', '0922222222']);
  });

  it('11 市話', () => {
    expect(parse('(05)587-1234').fields.phone).toBe('055871234');
  });

  it('12 只寫區名：多縣市不填、唯一才補', () => {
    expect(parse('東區XX路1號').fields.district).toBeUndefined();
    expect(parse('西屯區XX路1號').fields).toMatchObject({ district: '臺中市', area: '西屯區' });
  });

  it('13 跨年換算', () => {
    vi.setSystemTime(new Date('2025-12-30T04:00:00Z'));
    expect(parse('1/3 到').dateMentions[0].parsed).toBe('2026-01-03');
  });

  it('14 時段填 preferredTime', () => {
    expect(parse('下午送').fields.preferredTime).toBe('下午');
  });

  it('15 病態輸入不卡住且結果正確', () => {
    const r = parse(`${'1'.repeat(1500)}${'，'.repeat(1500)}0912-345-67`);
    expect(r.fields.phone).toBeUndefined();
    expect(parse('x'.repeat(4001)).empty).toBe(true);
  });

  it('16 超量不填、列出上限', () => {
    const r = parse('原味蘿蔔糕101條');
    expect(r.quantities).toEqual({});
    expect(r.overLimit).toEqual([{ productId: 'p-radish', requested: 101, limit: 50 }]);
  });

  it('17 付款否定語不誤判', () => {
    expect(parse('還沒匯款').paidClaim).toBeUndefined();
    expect(parse('不是貨到付款，我轉帳').paymentChoice).toBe('bank-unpaid');
  });

  it('18 地址更正以最後為準', () => {
    const r = parse('台中市西屯區XX路1號\n地址打錯了,改成台中市西屯區XX路2號');
    expect(r.fields.address).toBe('XX路2號');
    expect(r.warnings.some((w) => w.includes('多個地址'))).toBe(false);
  });

  it('19 兩位收件人不拼單', () => {
    const r = parse('王小明小姐收\n台中市西屯區XX路1號\n李小華先生收\n台南市永康區YY路2號');
    expect(r.fields.customerName).toBeUndefined();
    expect(r.fields.address).toBeUndefined();
  });

  it('20 只有寒暄', () => {
    const r = parse('你好，請問還有貨嗎');
    expect(r.empty).toBe(true);
    expect(r.fields).toEqual({});
  });

  it('改單語句與否定不自動填', () => {
    expect(parse('原味蘿蔔糕改成3條').quantities).toEqual({});
    expect(parse('不要原味蘿蔔糕').quantities).toEqual({});
  });

  it('中文數字無單位不當數量', () => {
    expect(parse('原味蘿蔔糕一定要好吃').quantities).toEqual({});
  });
});

describe('parseSmartPaste：Dot 審查回歸（斷言不得錯填）', () => {
  it('沒有任何結尾標記的文字不得直接填入', () => {
    const r = parseRaw('收件人：王小美\n0900000001');
    expect(r.speakerMode).toBe('unknown');
    expect(r.fields).toEqual({});
    expect(r.recipientCard).toMatchObject({ customerName: '王小美', phone: '0900000001' });
  });

  it('選取從店家訊息中段開始：已讀前的文字屬店家', () => {
    const r = parseRaw('預計星期四或五到貨唷\n原味蘿蔔糕2條\n已讀\n22:09');
    expect(r.quantities).toEqual({});
    expect(r.candidates).toEqual([]);
  });

  it('超量數字完整讀取，不截成前三碼', () => {
    const r = parse('原味蘿蔔糕1000條');
    expect(r.quantities).toEqual({});
    expect(r.overLimit).toEqual([{ productId: 'p-radish', requested: 1000, limit: 50 }]);
  });

  it('同一個數量不被兩個品項共用', () => {
    const r = parse('原味蘿蔔糕2條 芋頭糕');
    expect(r.quantities).toEqual({ 'p-radish': 2 });
    expect(r.warnings.some((w) => w.includes('芋頭粿') && w.includes('沒有寫數量'))).toBe(true);
  });

  it('後續取消會阻止該品項自動填入', () => {
    const r = parse('原味蘿蔔糕2條\n原味蘿蔔糕取消');
    expect(r.quantities).toEqual({});
    expect(r.candidates).toContainEqual(expect.objectContaining({ field: 'quantities', productId: 'p-radish', value: 2 }));
  });

  it('無品名的否定不變成訂單', () => {
    expect(parse('不要2條', SINGLE_PRODUCT_OPTIONS).quantities).toEqual({});
  });

  it('多個地址且無更正語句：不擇一，只列候選', () => {
    const r = parse('新北市三重區和平路1號\n新北市三重區仁愛路2號');
    expect(r.fields.address).toBeUndefined();
    expect(r.candidates.filter((c) => c.field === 'address')).toHaveLength(2);
  });

  it('地址中的空白不截斷門牌', () => {
    expect(parse('新北市三重區和平路 10巷20弄3號2樓').fields.address).toBe('和平路10巷20弄3號2樓');
  });

  it('地址缺門牌不填入', () => {
    const r = parse('新北市三重區和平路');
    expect(r.fields.address).toBeUndefined();
  });

  it('夾在兩個地址之間的樓層不歸屬', () => {
    const r = parse('新北市三重區和平路1號\n3樓\n地址改成新北市三重區仁愛路2號');
    expect(r.fields.address).toBe('仁愛路2號');
    expect(r.warnings.some((w) => w.includes('夾在兩個地址之間'))).toBe(true);
  });

  it('電話中的 711、否定句、其他超商都不觸發 7-11', () => {
    expect(parse('0900711001').fields.deliveryMethod).toBeUndefined();
    expect(parse('不要7-11,請宅配到府').fields.deliveryMethod).toBe('宅配到府');
    expect(parse('全家店到店').fields.deliveryMethod).toBeUndefined();
  });

  it('問句的配送方式只當候選', () => {
    const r = parse('可以自取嗎');
    expect(r.fields.deliveryMethod).toBeUndefined();
    expect(r.candidates).toContainEqual(expect.objectContaining({ field: 'deliveryMethod', value: '來店自取' }));
  });

  it('付款與時段的否定不當肯定；晚上只提示', () => {
    expect(parse('不要轉帳').paymentChoice).toBeUndefined();
    expect(parse('不要上午送,請下午送').fields.preferredTime).toBe('下午');
    const evening = parse('晚上送');
    expect(evening.fields.preferredTime).toBeUndefined();
    expect(evening.warnings.some((w) => w.includes('晚上'))).toBe(true);
  });

  it('代收指示不是姓名；省略稱謂的「XX收」只當候選', () => {
    expect(parse('管理室代收').fields.customerName).toBeUndefined();
    const r = parse('陳小明收');
    expect(r.fields.customerName).toBeUndefined();
    expect(r.candidates).toContainEqual(expect.objectContaining({ field: 'customerName', value: '陳小明' }));
  });

  it('商品卡片價格不進金額比對', () => {
    const r = parseRaw('NT $250\n線上訂購\n已讀\n8:54\n原味蘿蔔糕1條\n12:47');
    expect(r.amountMentions).toEqual([]);
    expect(r.quantities).toEqual({ 'p-radish': 1 });
  });

  it('不存在的日期不換算', () => {
    expect(parse('2月31號可以嗎?').dateMentions).toEqual([{ text: '2月31號可以嗎?' }]);
  });

  it('單獨一行的日期不當分隔線刪除', () => {
    expect(parse('2月1日').dateMentions[0]).toMatchObject({ parsed: '2026-02-01' });
  });

  it('只有地址時提供宅配候選但不填', () => {
    const r = parse('台南市永康區中華路二段123號');
    expect(r.fields.deliveryMethod).toBeUndefined();
    expect(r.candidates).toContainEqual(expect.objectContaining({ field: 'deliveryMethod', value: '宅配到府' }));
  });

  it('店址完全相同才排除，同前綴的其他門牌保留', () => {
    expect(parse('雲林縣西螺鎮中山路302-3號').fields.address).toBeUndefined();
    expect(parse('雲林縣西螺鎮中山路302-35號').fields.address).toBe('中山路302-35號');
  });

  it('不明段落的商品候選也套用上限', () => {
    const r = parseRaw('原味蘿蔔糕200條', 'facebook');
    expect(r.candidates.filter((c) => c.field === 'quantities')).toEqual([]);
  });
});

describe('parseSmartPaste：Dot 複審回歸', () => {
  it('日期分隔線先結束前一天沒有結尾證據的文字', () => {
    const r = parseRaw('收件人：王小美\n2026/12/20(日)\n收到\n12:31');
    expect(r.fields.customerName).toBeUndefined();
  });

  it('具名品項後的無品名改單、數量後的否定都阻止自動填入', () => {
    expect(parse('原味蘿蔔糕2條\n改成3條').quantities).toEqual({});
    expect(parse('芋頭糕2條不要了').quantities).toEqual({});
  });

  it('「各一」不跨句分配', () => {
    const r = parse('原味蘿蔔糕和芋頭糕各一。台式鹹蘿蔔糕有貨嗎?');
    expect(r.quantities).toEqual({ 'p-radish': 1, 'p-taro': 1 });
  });

  it('千分位數量不取尾數；改單候選也套用上限', () => {
    const r = parse('1,020條原味蘿蔔糕');
    expect(r.quantities).toEqual({});
    expect(parse('改成原味蘿蔔糕1000條').candidates.filter((c) => c.field === 'quantities')).toEqual([]);
  });

  it('更正綁定在地址原句，依實際出現順序', () => {
    const r = parse('新北市三重區和平路1號\n新北市三重區仁愛路2號\n更正:新北市三重區和平路1號');
    expect(r.fields.address).toBe('和平路1號');
    const s = parse('新北市三重區和平路1號\n新北市三重區仁愛路2號\n數量更正為兩條');
    expect(s.fields.address).toBeUndefined();
  });

  it('兩個明確收件人：姓名、電話、地址都不填', () => {
    const r = parseRaw('收件人:王小美\n0900000001\n12:30\n收件人:李小華\n新北市三重區和平路10號\n12:31');
    expect(r.fields.phone).toBeUndefined();
    expect(r.fields.address).toBeUndefined();
    expect(r.fields.customerName).toBeUndefined();
  });

  it('地址不吃進空白後的手機；樓層複述不重複', () => {
    const r = parse('新北市三重區和平路1號 0900000001');
    expect(r.fields).toMatchObject({ address: '和平路1號', phone: '0900000001' });
    expect(parse('新北市三重區和平路1號2樓\n2樓').fields.address).toBe('和平路1號2樓');
  });

  it('問句與否定的配送、付款不寫入', () => {
    expect(parse('可以宅配嗎?謝謝').fields.deliveryMethod).toBeUndefined();
    expect(parse('可以貨到付款嗎?').paymentChoice).toBeUndefined();
    expect(parse('不是轉帳').paymentChoice).toBeUndefined();
  });

  it('寄件人資料不進收件資料卡片', () => {
    const r = parseRaw('收件人:王小美\n\n寄件人電話:0900000002', 'other');
    expect(r.recipientCard).toBeUndefined();
  });
});

describe('parseSmartPaste：Dot 第三輪回歸', () => {
  it('寄件人標籤後下一行的電話不填給收件人', () => {
    const r = parse('收件人:王小美\n寄件人電話:\n0900000002');
    expect(r.fields.customerName).toBe('王小美');
    expect(r.fields.phone).toBeUndefined();
    expect(r.fields.contactMethod).toBeUndefined();
  });

  it('同一行兩位收件人：姓名與電話都不填', () => {
    const r = parse('收件人:王小美、收件人:李小華\n0900000002');
    expect(r.fields.customerName).toBeUndefined();
    expect(r.fields.phone).toBeUndefined();
  });

  it('樓層後的戶別要接上；不同樓層不亂併', () => {
    expect(parse('新北市三重區和平路1號2樓\n之1').fields.address).toBe('和平路1號2樓之1');
    const r = parse('新北市三重區和平路1號2樓\n3樓');
    expect(r.warnings.some((w) => w.includes('樓層'))).toBe(true);
  });

  it('整筆取消與前置否定數量都不填', () => {
    expect(parse('原味蘿蔔糕2條\n這筆訂單取消').quantities).toEqual({});
    expect(parse('不要2條原味蘿蔔糕').quantities).toEqual({});
  });

  it('小數數量整個拒絕', () => {
    expect(parse('0.5條原味蘿蔔糕').quantities).toEqual({});
  });

  it('付款問句以命中的那一行判斷；已付款不等於轉帳', () => {
    const r = parse('不要貨到付款\n可以轉帳嗎?');
    expect(r.paymentChoice).toBeUndefined();
    expect(r.candidates).toContainEqual(expect.objectContaining({ field: 'paymentChoice', value: 'bank-unpaid' }));
    const card = parse('我已付款,是刷卡');
    expect(card.paymentChoice).toBeUndefined();
  });

  it('提到其他超商且排除 7-11 時不填配送方式', () => {
    const r = parse('請寄全家,不是7-11');
    expect(r.fields.deliveryMethod).toBeUndefined();
    expect(r.warnings.some((w) => w.includes('其他超商'))).toBe(true);
  });
});

describe('門市地址不當收件地址', () => {
  it('「門市地址：」那行不進地址', () => {
    expect(parse('寄到大里中興7-11\n門市地址:臺中市大里區中興路10號').fields.address).toBeUndefined();
  });
});

