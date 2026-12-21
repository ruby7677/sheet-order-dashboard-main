import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseSmartPaste } from '../index';
import { FIXED_NOW, OPTIONS } from './fixtures';

/** LINE 桌機複製樣本（姓名、電話、地址、門市名已換成假資料；斷行、行序、空白行、時間缺漏照原樣）。 */
const SAMPLE_A = [
  '芋頭糕，鹹菜頭糕都各一，', '王小美0900000001', '19:44', '大里中興7-11謝謝', '19:45',
  '阿J', '好，感謝您', '預計星期四或五到貨唷', '已讀', '22:09',
  '2月1號可以嗎？', '22:53',
  '阿J', '已讀', '22:54', '哦，您這筆訂單是要除夕前到是嗎？', '對的，怕有保存期限關係，多', '謝', '22:55',
  '阿J', '已讀', '22:56', '好，我幫您安排除夕前1-3天到貨',
].join('\n');

const SAMPLE_B = [
  '我要訂原味蘿蔔糕2個和台式鹹蘿蔔糕1個', '12:49', '2樓', '新北市三重區和平路10巷20弄3號', '李小華小姐收', '', '0900000002',
].join('\n');

const SAMPLE_C = [
  '張金花訂芋頭口味一條', '12:47', '阿J', '已讀', '12:57', '好的，在麻煩給我們收貨人姓名地址', '電話唷',
  '@張金花', '0900000003', '地址：台中市南屯區某某里和樂巷5弄5號',
].join('\n');

const parse = (text: string, source: 'line' | 'facebook' = 'line') => parseSmartPaste({ text, options: OPTIONS, source });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
});
afterEach(() => vi.useRealTimers());

describe('parseSmartPaste：LINE 桌機樣本', () => {
  it('22 樣本 A：7-11、分配式數量、店家日期不進任何層', () => {
    const r = parse(SAMPLE_A);
    expect(r.quantities).toEqual({ 'p-taro': 1, 'p-hk': 1 });
    expect(r.fields).toMatchObject({ phone: '0900000001', deliveryMethod: '7-11門市', contactMethod: '電話' });
    expect(r.storeQuery).toBe('大里中興');
    expect(r.fields.customerName).toBeUndefined();
    expect(r.candidates).toContainEqual(expect.objectContaining({ field: 'customerName', value: '王小美' }));
    expect(r.dateMentions.map((d) => d.text)).toEqual(['2月1號可以嗎?']);
    expect(r.dateMentions[0].parsed).toBe('2026-02-01');
    expect(r.paymentChoice).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain('除夕前1-3天');
    expect(JSON.stringify(r)).not.toContain('星期四或五');
  });

  it('23 樣本 B：結尾沒有時間的收件資料進卡片；樓層合併、門牌數字不當數量', () => {
    const r = parse(SAMPLE_B);
    expect(r.speakerMode).toBe('partial');
    expect(r.quantities).toEqual({ 'p-radish': 2, 'p-hk': 1 });
    expect(r.fields.customerName).toBeUndefined();
    expect(r.recipientCard).toMatchObject({
      customerName: '李小華', phone: '0900000002', district: '新北市', area: '三重區', address: '和平路10巷20弄3號2樓',
    });
    expect(r.warnings.some((w) => w.includes('樓層'))).toBe(true);
  });

  it('23b 樣本 B 補上結尾時間：收件資料直接填入', () => {
    const r = parse(`${SAMPLE_B}\n12:50`);
    expect(r.speakerMode).toBe('resolved');
    expect(r.fields).toMatchObject({ customerName: '李小華', phone: '0900000002', address: '和平路10巷20弄3號2樓' });
    expect(r.confidence.address).toBe('low');
    expect(r.confidence.deliveryMethod).toBe('low');
  });

  it('24 樣本 C：不明段落的收件資料只放卡片', () => {
    const r = parse(SAMPLE_C);
    expect(r.speakerMode).toBe('partial');
    expect(r.quantities).toEqual({ 'p-taro': 1 });
    expect(r.recipientCard?.customerName).toBe('張金花');
    expect(r.fields.customerName).toBeUndefined();
    expect(r.fields.phone).toBeUndefined();
    expect(r.fields.address).toBeUndefined();
    expect(r.recipientCard).toMatchObject({
      customerName: '張金花', phone: '0900000003', district: '臺中市', area: '南屯區', address: '某某里和樂巷5弄5號',
    });
    expect(r.candidates).toContainEqual(expect.objectContaining({ field: 'customerName', value: '張金花' }));
  });

  it('25 店家自己的電話與店址不進任何層', () => {
    const r = parse(['可以自取嗎', '10:00', '阿J', '已讀', '10:05', '0933-477226', '雲林縣西螺鎮中山路302-3號'].join('\n'));
    expect(r.recipientCard).toBeUndefined();
    expect(r.candidates.filter((c) => c.field === 'phone' || c.field === 'address')).toEqual([]);
    expect(r.fields.phone).toBeUndefined();
  });

  it('26 FB 來源：發話者不明模式，只產生候選與卡片', () => {
    const r = parse(SAMPLE_B, 'facebook');
    expect(r.speakerMode).toBe('unknown');
    expect(r.quantities).toEqual({});
    expect(r.fields.phone).toBeUndefined();
    expect(r.recipientCard).toMatchObject({ customerName: '李小華', phone: '0900000002' });
    expect(r.candidates).toContainEqual(expect.objectContaining({ field: 'quantities', productId: 'p-radish', value: 2 }));
  });

  it('27 重貼冪等', () => {
    expect(parse(SAMPLE_B)).toEqual(parse(SAMPLE_B));
  });

  it('28 金額只比對不當數量', () => {
    const r = parse(`${SAMPLE_B}\n12:50\n我轉850元對嗎\n12:51`);
    expect(r.amountMentions).toEqual([{ text: '我轉850元對嗎', amount: 850 }]);
    expect(r.paymentChoice).toBeUndefined(); // 問句只當候選
    expect(r.candidates).toContainEqual(expect.objectContaining({ field: 'paymentChoice', value: 'bank-unpaid' }));
    expect(r.quantities).toEqual({ 'p-radish': 2, 'p-hk': 1 });
  });

  it('29 聊天室標題含取消', () => {
    const r = parse(`王小美/取消\n${SAMPLE_B}`);
    expect(r.warnings.some((w) => w.includes('取消'))).toBe(true);
    expect(r.candidates.some((c) => String(c.value).includes('取消'))).toBe(false);
  });
});
