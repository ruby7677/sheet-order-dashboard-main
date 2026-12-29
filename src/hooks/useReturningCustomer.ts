import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { parseAddressLine } from '@/lib/smartPaste/fields';
import type { ApplyPlan, FormSnapshot } from '@/lib/smartPaste/apply';
import { fetchCustomers } from '@/services/customerService';
import { canonicalizePhone } from '@/services/orderService';
import type { CustomerWithStats } from '@/types/customer';

export type ReturningState =
  | { status: 'idle' }
  | { status: 'loading'; phone: string }
  | { status: 'none'; phone: string }
  | { status: 'error'; phone: string }
  | { status: 'multiple'; phone: string; matches: CustomerWithStats[] }
  | { status: 'found'; phone: string; customer: CustomerWithStats; conflicts: string[] };

const TIMEOUT_MS = 5000;

/**
 * 以完整 E.164 比對舊客；只查手機，市話與無效號碼不查。失敗或逾時不擋手抄流程。
 * 結果綁定查詢時的電話：電話改變立即作廢，選擇與帶入前再比對一次。
 */
export function useReturningCustomer(generation: MutableRefObject<number>, phone: string) {
  const [state, setState] = useState<ReturningState>({ status: 'idle' });
  const sequence = useRef(0);
  const phoneRef = useRef(phone);
  const canonicalNow = canonicalizePhone(phone);

  useEffect(() => {
    phoneRef.current = phone;
    // 電話改了：作廢進行中的查詢與舊結果
    if (state.status !== 'idle' && canonicalizePhone(phone) !== state.phone) {
      sequence.current += 1;
      setState({ status: 'idle' });
    }
  }, [phone, state]);

  const lookup = useCallback((target: string) => {
    const canonical = canonicalizePhone(target);
    if (!canonical) {
      setState({ status: 'idle' });
      return;
    }
    const ticket = ++sequence.current;
    const startGeneration = generation.current;
    const stillValid = () =>
      ticket === sequence.current && startGeneration === generation.current && canonicalizePhone(phoneRef.current) === canonical;
    setState({ status: 'loading', phone: canonical });
    const timeout = new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS));
    Promise.race([fetchCustomers({ search: canonical }), timeout])
      .then((customers) => {
        if (!stillValid()) return;
        const matches = customers.filter((c) => (c.normalizedPhone ?? canonicalizePhone(c.phone)) === canonical);
        if (!matches.length) setState({ status: 'none', phone: canonical });
        else if (matches.length > 1) setState({ status: 'multiple', phone: canonical, matches });
        else setState({ status: 'found', phone: canonical, customer: matches[0], conflicts: [] });
      })
      .catch(() => {
        if (stillValid()) setState({ status: 'error', phone: canonical });
      });
  }, [generation]);

  const choose = useCallback((customer: CustomerWithStats) => {
    if (state.status !== 'multiple' || canonicalizePhone(phoneRef.current) !== state.phone) return;
    setState({ status: 'found', phone: state.phone, customer, conflicts: [] });
  }, [state]);

  const reset = useCallback(() => {
    sequence.current += 1;
    setState({ status: 'idle' });
  }, []);

  /** 「帶入舊客資料」：只補空白欄位，衝突欄位只列出不覆蓋。超商與自取的舊地址不帶入。 */
  const apply = useCallback(
    (snapshot: () => FormSnapshot | null, commit: (plan: ApplyPlan) => void) => () => {
      const snap = snapshot();
      if (!snap || state.status !== 'found' || canonicalizePhone(snap.fields.phone) !== state.phone) return;
      const { customer } = state;
      const plan: ApplyPlan = { fields: {}, quantities: {}, lowFields: [], changes: [] };
      const conflicts: string[] = [];
      if (!snap.fields.customerName) plan.fields.customerName = customer.name;
      else if (snap.fields.customerName !== customer.name) conflicts.push(`姓名：目前「${snap.fields.customerName}」，舊客「${customer.name}」`);
      const home = /宅配|到府/.test(customer.deliveryMethod) || (!customer.deliveryMethod && Boolean(parseAddressLine(customer.address)));
      const parsed = home ? parseAddressLine(customer.address) : null;
      if (!home) {
        if (customer.deliveryMethod) conflicts.push(`舊客上次為「${customer.deliveryMethod}」，地址未帶入${/7-11|超商|門市/.test(customer.deliveryMethod) ? '，請重新搜尋門市' : ''}`);
      } else if (parsed?.district && parsed.area && snap.fields.deliveryMethod === '宅配到府') {
        if (!snap.fields.district && !snap.fields.area && !snap.fields.address) {
          Object.assign(plan.fields, { district: parsed.district, area: parsed.area, address: parsed.address });
          plan.lowFields.push('address');
        } else if (`${snap.fields.district}${snap.fields.area}${snap.fields.address}` !== `${parsed.district}${parsed.area}${parsed.address}`) {
          conflicts.push(`地址：目前「${snap.fields.district}${snap.fields.area}${snap.fields.address}」，舊客「${customer.address}」`);
        }
      }
      // 姓名不同可能是共用電話的另一人：一律不寫入，只列出差異讓接單者手動判斷
      const nameConflict = Boolean(snap.fields.customerName && snap.fields.customerName !== customer.name);
      if (!nameConflict) commit(plan);
      setState({
        status: 'found', phone: state.phone, customer,
        conflicts: nameConflict ? ['姓名與舊客不同，可能是共用電話的另一人，未帶入任何資料', ...conflicts] : conflicts.length ? conflicts : ['已帶入空白欄位'],
      });
    },
    [state]
  );

  // 畫面只顯示屬於目前電話的結果
  const visible = useMemo<ReturningState>(
    () => (state.status !== 'idle' && state.phone !== canonicalNow ? { status: 'idle' } : state),
    [state, canonicalNow]
  );
  return useMemo(() => ({ state: visible, lookup, choose, reset, apply }), [visible, lookup, choose, reset, apply]);
}
