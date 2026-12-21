import { describe, expect, it } from 'vitest';
import { INITIAL_MANUAL_FIELDS } from '@/lib/manualOrderForm';
import { planCandidate, planRecipientCard, planSmartPasteApply, type FormSnapshot } from '../apply';
import type { SmartPasteResult } from '../types';
import { OPTIONS } from './fixtures';

const snap = (over: Partial<FormSnapshot> = {}): FormSnapshot => ({
  options: OPTIONS, fields: { ...INITIAL_MANUAL_FIELDS }, quantities: {}, paymentChoice: '', storeQuery: '', touched: new Set(), ...over,
});
const result = (over: Partial<SmartPasteResult>): SmartPasteResult => ({
  fields: {}, quantities: {}, candidates: [], dateMentions: [], amountMentions: [], speakerMode: 'resolved', confidence: {}, warnings: [], empty: false, ...over,
});

describe('planSmartPasteApply', () => {
  it('補空欄不會因切換配送方式清掉已選日期', () => {
    const plan = planSmartPasteApply(result({ fields: { deliveryMethod: '來店自取' } }), snap({ fields: { ...INITIAL_MANUAL_FIELDS, preferredDate: '2026-01-20' } }), 'fill');
    expect(plan.fields.deliveryMethod).toBeUndefined();
    expect(plan.changes).toEqual([]);
    expect(plan.notes?.[0]).toContain('未自動切換');
  });

  it('覆蓋清單列出連帶清掉的日期與門市、搜尋字與品項名稱', () => {
    const s = snap({
      fields: { ...INITIAL_MANUAL_FIELDS, deliveryMethod: '7-11門市', preferredDate: '2026-01-20', storeId: '123456', storeName: 'A店' },
      quantities: { 'p-radish': 1 }, storeQuery: 'A',
    });
    const plan = planSmartPasteApply(result({ fields: { deliveryMethod: '來店自取' }, quantities: { 'p-radish': 3 } }), s, 'overwrite');
    const labels = plan.changes.map((c) => c.label);
    expect(labels).toEqual(expect.arrayContaining(['配送方式', '日期', '門市', '門市店號', '原味蘿蔔糕數量']));
    const store = planSmartPasteApply(result({ fields: {}, storeQuery: 'B' }), snap({ fields: { ...INITIAL_MANUAL_FIELDS, deliveryMethod: '7-11門市' }, storeQuery: 'A' }), 'overwrite');
    expect(store.changes).toContainEqual({ label: '門市搜尋字', from: 'A', to: 'B' });
  });

  it('預設值（不指定、電話）不算既有內容，補空欄不需確認', () => {
    const plan = planSmartPasteApply(result({ fields: { preferredTime: '下午', phone: '0900000001', contactMethod: '電話' } }), snap(), 'fill');
    expect(plan.fields).toMatchObject({ preferredTime: '下午', phone: '0900000001' });
    expect(plan.changes).toEqual([]);
  });

  it('已收費永不被降級', () => {
    expect(planSmartPasteApply(result({ paymentChoice: 'bank-unpaid' }), snap({ paymentChoice: 'bank-paid' }), 'overwrite').paymentChoice).toBeUndefined();
  });
});

describe('planCandidate / planRecipientCard', () => {
  it('採用地址候選會清掉門市與日期時需確認', () => {
    const s = snap({ fields: { ...INITIAL_MANUAL_FIELDS, deliveryMethod: '7-11門市', storeId: '123456', storeName: 'A店', preferredDate: '2026-01-20' } });
    const plan = planCandidate({ field: 'address', value: '台中市西屯區XX路1號', source: '' }, s);
    expect(plan.changes.map((c) => c.label)).toEqual(expect.arrayContaining(['配送方式', '門市店號', '日期']));
  });

  it('收件卡片與現值矛盾時整組不套用', () => {
    const plan = planRecipientCard({ customerName: '王小姐', phone: '0900000001', source: '' }, snap({ fields: { ...INITIAL_MANUAL_FIELDS, customerName: '陳小姐' } }));
    expect(plan.fields).toEqual({});
    expect(plan.notes?.[0]).toContain('可能不是同一人');
  });
});

describe('T2 第 2 輪回歸', () => {
  it('補空欄：姓名與現值不同時整組收件資料暫停，商品照補', () => {
    const plan = planSmartPasteApply(
      result({ fields: { customerName: '王小美', phone: '0900000001', district: '新北市', area: '三重區', address: '和平路10號' }, quantities: { 'p-radish': 2 } }),
      snap({ fields: { ...INITIAL_MANUAL_FIELDS, customerName: '陳小雅' } }), 'fill');
    expect(plan.fields.phone).toBeUndefined();
    expect(plan.fields.address).toBeUndefined();
    expect(plan.quantities).toEqual({ 'p-radish': 2 });
  });

  it('配送方式未切換時不帶入相依的地址與門市', () => {
    const plan = planSmartPasteApply(
      result({ fields: { deliveryMethod: '7-11門市', district: '臺中市', area: '大里區', address: '中興路10號' }, storeQuery: '大里中興' }),
      snap({ fields: { ...INITIAL_MANUAL_FIELDS, preferredDate: '2026-01-20' } }), 'fill');
    expect(plan.fields.address).toBeUndefined();
    expect(plan.storeQuery).toBeUndefined();
  });

  it('卡片地址與已填地址不同時整組不套用', () => {
    const plan = planRecipientCard(
      { phone: '0900000001', district: '新北市', area: '三重區', address: '仁愛路2號', source: '' },
      snap({ fields: { ...INITIAL_MANUAL_FIELDS, district: '新北市', area: '三重區', address: '和平路1號' } }));
    expect(plan.fields).toEqual({});
  });

  it('手動選回預設值、手動歸零的數量，覆蓋時要列入確認', () => {
    const touched = new Set<import('../apply').TouchedKey>(['preferredTime', 'q:p-radish']);
    const plan = planSmartPasteApply(result({ fields: { preferredTime: '下午' }, quantities: { 'p-radish': 2 } }), snap({ touched }), 'overwrite');
    expect(plan.changes.map((c) => c.label)).toEqual(expect.arrayContaining(['時段', '原味蘿蔔糕數量']));
  });
});

