import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ManualOrderFields, PaymentChoice } from '@/components/ManualOrderFormSections';
import { parseSmartPaste, type SmartPasteCandidate, type SmartPasteResult, type SmartPasteSource } from '@/lib/smartPaste';
import {
  planCandidate, planRecipientCard, planSmartPasteApply, type ApplyPlan, type FieldKey, type FormSnapshot, type TouchedKey,
} from '@/lib/smartPaste/apply';
import type { ManualOptions } from '@/services/manualOrderService';
import { useReturningCustomer } from './useReturningCustomer';

const SOURCE_KEY = 'smartPaste.source';
const readSource = (): SmartPasteSource => {
  try {
    const saved = window.localStorage.getItem(SOURCE_KEY);
    return saved === 'facebook' || saved === 'other' ? saved : 'line';
  } catch {
    return 'line';
  }
};
/** 手改某個鍵時要一併移除的低信心標示。 */
const LOW_KEYS_FOR: Partial<Record<string, FieldKey[]>> = {
  paymentChoice: ['paymentMethod'], storeQuery: ['storeName'], district: ['address'], area: ['address'], address: ['address'],
};

export interface SmartPasteForm {
  options: ManualOptions | null;
  fields: ManualOrderFields;
  quantities: Record<string, number>;
  paymentChoice: PaymentChoice;
  storeQuery: string;
  setFields: (update: (previous: ManualOrderFields) => ManualOrderFields) => void;
  setQuantities: (update: (previous: Record<string, number>) => Record<string, number>) => void;
  choosePayment: (choice: PaymentChoice) => void;
  searchStore: (query: string) => void;
  /** 不為 null 時停用智慧貼上並顯示原因。 */
  disabledReason: string | null;
  /** 進入核對、待確認恢復等狀態改變時變動，讓進行中的查詢結果失效。 */
  lockKey: string;
}

/** 等待確認的套用：確認時以最新表單重新計算，差異變了就要求再確認一次。 */
type PendingConfirm = { plan: ApplyPlan; redo: (snap: FormSnapshot) => ApplyPlan };

/** 智慧貼上狀態與套用邏輯。貼上內容只存在記憶體，不寫入任何儲存。 */
export function useSmartPaste(form: SmartPasteForm) {
  const [text, setTextState] = useState('');
  const [source, setSourceState] = useState<SmartPasteSource>(readSource);
  const [result, setResult] = useState<SmartPasteResult | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [lowFields, setLowFields] = useState<ReadonlySet<FieldKey>>(new Set());
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const touched = useRef(new Set<TouchedKey>());
  const generation = useRef(0);
  const focusTimer = useRef<number | undefined>(undefined);
  const focusInputAfterReload = useRef(false);
  const formRef = useRef(form);
  useLayoutEffect(() => {
    formRef.current = form; // 只在提交後更新，非同步回呼不會讀到未提交的 render
  });
  const returning = useReturningCustomer(generation, form.fields.phone);

  // 進入核對、待確認或停用狀態改變時：作廢進行中的查詢、關閉待確認的覆蓋、取消焦點移動。
  useEffect(() => {
    generation.current += 1;
    setPendingConfirm(null);
    window.clearTimeout(focusTimer.current);
  }, [form.lockKey, form.disabledReason]);
  useEffect(() => () => window.clearTimeout(focusTimer.current), []);

  const snapshot = useCallback((): FormSnapshot | null => {
    const f = formRef.current;
    if (!f.options || f.disabledReason) return null;
    return { options: f.options, fields: f.fields, quantities: f.quantities, paymentChoice: f.paymentChoice, storeQuery: f.storeQuery, touched: touched.current };
  }, []);

  /** 與表單現值相同的候選不顯示（例如表單預設就是宅配到府）。 */
  const isRedundant = useCallback((c: SmartPasteCandidate, fields: ManualOrderFields, quantities: Record<string, number>, payment: PaymentChoice) => {
    if (c.field === 'quantities') return quantities[c.productId ?? ''] === c.value;
    if (c.field === 'paymentChoice') return payment === c.value;
    return c.field in fields && fields[c.field as FieldKey] === c.value;
  }, []);

  const focusNext = useCallback((parsed: SmartPasteResult | null, plan: ApplyPlan) => {
    window.clearTimeout(focusTimer.current);
    const startGeneration = generation.current;
    focusTimer.current = window.setTimeout(() => {
      const f = formRef.current;
      if (startGeneration !== generation.current || f.disabledReason) return;
      const merged = { ...f.fields, ...plan.fields };
      const quantities = { ...f.quantities, ...plan.quantities };
      const ids = [
        parsed?.recipientCard ? 'smart-paste-card-apply' : '',
        parsed?.candidates.some((c) => !isRedundant(c, merged, quantities, plan.paymentChoice ?? f.paymentChoice)) ? 'smart-paste-candidate-0' : '',
        !Object.values(quantities).some((q) => q > 0) && f.options?.products[0] ? `quantity-${f.options.products[0].id}` : '',
        !merged.customerName ? 'manual-customerName' : '',
        !merged.phone ? 'manual-phone' : '',
        !merged.preferredDate ? 'manual-date' : '',
        merged.deliveryMethod === '宅配到府' && !merged.address ? 'manual-address' : '',
        merged.deliveryMethod === '7-11門市' && !merged.storeId ? 'manual-store-search' : '',
        !f.paymentChoice && !plan.paymentChoice ? 'manual-payment' : '',
      ];
      for (const id of ids) {
        const element = id ? document.getElementById(id) : null;
        if (element && !(element as HTMLInputElement).disabled) {
          element.focus();
          return;
        }
      }
    }, 0);
  }, [isRedundant]);

  const commit = useCallback((plan: ApplyPlan, parsed: SmartPasteResult | null) => {
    const f = formRef.current;
    if (f.disabledReason) return;
    if (Object.keys(plan.fields).length) f.setFields((previous) => ({ ...previous, ...plan.fields }));
    if (Object.keys(plan.quantities).length) f.setQuantities((previous) => ({ ...previous, ...plan.quantities }));
    if (plan.paymentChoice) f.choosePayment(plan.paymentChoice);
    if (plan.storeQuery) f.searchStore(plan.storeQuery);
    if (plan.lowFields.length) setLowFields((previous) => new Set([...previous, ...plan.lowFields]));
    if (plan.fields.phone) returning.lookup(plan.fields.phone);
    focusNext(parsed, plan);
  }, [focusNext, returning]);

  /** 有既有內容會被改掉時先確認，否則直接套用。 */
  const applyOrConfirm = useCallback((redo: (snap: FormSnapshot) => ApplyPlan, parsed: SmartPasteResult | null) => {
    const snap = snapshot();
    if (!snap) return false;
    const plan = redo(snap);
    setNotes(plan.notes ?? []);
    if (plan.changes.length) setPendingConfirm({ plan, redo });
    else commit(plan, parsed);
    return true;
  }, [commit, snapshot]);

  const run = useCallback((raw: string, mode: 'fill' | 'overwrite') => {
    const f = formRef.current;
    if (!f.options || f.disabledReason || !raw.trim()) return;
    const parsed = parseSmartPaste({ text: raw, options: f.options, source, currentFields: f.fields });
    setResult(parsed);
    applyOrConfirm((snap) => planSmartPasteApply(parsed, snap, mode), parsed);
  }, [applyOrConfirm, source]);

  const confirmPending = useCallback(() => {
    const pending = pendingConfirm;
    const snap = snapshot();
    if (!pending || !snap) {
      setPendingConfirm(null);
      return;
    }
    // 以最新表單（含庫存、鎖定、已收費狀態）重算；差異不同就重新請接單者確認
    const fresh = pending.redo(snap);
    if (JSON.stringify(fresh.changes) !== JSON.stringify(pending.plan.changes)) {
      setPendingConfirm({ plan: fresh, redo: pending.redo });
      return;
    }
    setPendingConfirm(null);
    commit(fresh, result);
  }, [commit, pendingConfirm, result, snapshot]);

  /** 編輯文字或改來源後，舊的解析結果作廢，避免採用到不屬於目前文字的候選。 */
  const setText = useCallback((next: string) => {
    setTextState(next);
    setResult(null);
    setNotes([]);
    setPendingConfirm(null);
  }, []);
  const setSource = useCallback((next: SmartPasteSource) => {
    setSourceState(next);
    setResult(null);
    setNotes([]);
    try {
      window.localStorage.setItem(SOURCE_KEY, next);
    } catch {
      /* 無法儲存時只影響下次預設值 */
    }
  }, []);

  const onPaste = useCallback((event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = event.clipboardData.getData('text/plain');
    event.preventDefault();
    setText(pasted); // 每次替換原文都先作廢舊結果與待確認操作
    run(pasted, 'fill');
  }, [run, setText]);

  const adoptCandidate = useCallback((candidate: SmartPasteCandidate) => {
    if (applyOrConfirm((snap) => planCandidate(candidate, snap), null)) {
      setResult((previous) => previous && { ...previous, candidates: previous.candidates.filter((c) => c !== candidate) });
    }
  }, [applyOrConfirm]);

  const adoptCard = useCallback(() => {
    const card = result?.recipientCard;
    if (card && applyOrConfirm((snap) => planRecipientCard(card, snap), null)) {
      setResult((previous) => previous && { ...previous, recipientCard: undefined });
    }
  }, [applyOrConfirm, result]);

  const choosePhone = useCallback((phone: string) => {
    adoptCandidate({ field: 'phone', value: phone, source: '' });
    setResult((previous) => previous && { ...previous, phoneCandidates: undefined });
  }, [adoptCandidate]);

  /** 接單者手動修改欄位時呼叫：記為已手改並移除對應的低信心標示。 */
  const markTouched = useCallback((key: TouchedKey) => {
    touched.current.add(key);
    const keys = LOW_KEYS_FOR[key] ?? [key as FieldKey];
    setLowFields((previous) => {
      if (!keys.some((k) => previous.has(k))) return previous;
      const next = new Set(previous);
      keys.forEach((k) => next.delete(k));
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    setTextState('');
    setResult(null);
    setNotes([]);
    setPendingConfirm(null);
  }, []);

  /** 建立下一張時呼叫：清空所有智慧貼上狀態，設定重新載入後把焦點移回貼上框。 */
  const reset = useCallback(() => {
    clear();
    setLowFields(new Set());
    touched.current = new Set();
    generation.current += 1;
    window.clearTimeout(focusTimer.current);
    returning.reset();
    focusInputAfterReload.current = true;
  }, [clear, returning]);

  useEffect(() => {
    if (!focusInputAfterReload.current || !form.options || form.disabledReason) return;
    focusInputAfterReload.current = false;
    window.setTimeout(() => document.getElementById('smart-paste-input')?.focus(), 0);
  }, [form.options, form.disabledReason]);

  const visibleCandidates = (result?.candidates ?? []).filter((c) => !isRedundant(c, form.fields, form.quantities, form.paymentChoice));

  return {
    text, setText, source, setSource, result, notes, visibleCandidates, lowFields,
    pendingChanges: pendingConfirm?.plan.changes ?? null,
    returning: returning.state,
    disabledReason: form.disabledReason,
    parse: () => run(text, 'fill'),
    overwrite: () => run(text, 'overwrite'),
    confirmPending,
    cancelPending: () => setPendingConfirm(null),
    onPaste, adoptCandidate, adoptCard, choosePhone, clear, reset, markTouched,
    retryReturning: () => returning.lookup(formRef.current.fields.phone),
    applyReturning: returning.apply(snapshot, (plan) => commit(plan, null)),
    chooseReturning: returning.choose,
  };
}

export type SmartPasteController = ReturnType<typeof useSmartPaste>;
