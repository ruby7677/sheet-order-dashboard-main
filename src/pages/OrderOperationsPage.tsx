import { ManagementCard, CheckoutCard, AuditCard, type Management, type Checkout, type Audit } from '@/components/OperationCards';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ReconcileReasonDialog } from '@/components/ReconcileReasonDialog';
import { clearResolvedOperation } from '@/services/orderMutations';
import {
  loadOperationsPage,
  OperationsCapacityError,
  OperationsPageExpiredError,
  OperationsPaginationError,
  type OperationsEndpoint,
  type OperationsPageState,
} from '@/services/operationsPagination';

type SectionLoadState = 'loading' | 'success' | 'error';
type FailedAction = 'refresh' | 'more' | null;
type SectionErrorKind = 'expired' | 'capacity' | 'invalid' | 'other' | null;

interface OperationsSection<T> {
  page: OperationsPageState<T> | null;
  status: SectionLoadState;
  loadingMore: boolean;
  errorKind: SectionErrorKind;
  failedAction: FailedAction;
  reload: () => Promise<void>;
  loadMore: () => Promise<void>;
}
interface PendingAgeCounts {
  overdue: number;
  timeUnconfirmed: number;
}

const PENDING_ALERT_AGE_MS = 30 * 60 * 1000;
const CLOCK_REFRESH_MS = 60 * 1000;
const ALLOWED_CLOCK_SKEW_MS = 5 * 60 * 1000;

function countPendingAge(rows: ReadonlyArray<{ created_at: string }>, now: number): PendingAgeCounts {
  return rows.reduce<PendingAgeCounts>((counts, row) => {
    const createdAt = Date.parse(row.created_at || '');
    if (!Number.isFinite(createdAt) || createdAt > now + ALLOWED_CLOCK_SKEW_MS) {
      counts.timeUnconfirmed += 1;
    } else if (now - createdAt >= PENDING_ALERT_AGE_MS) {
      counts.overdue += 1;
    }
    return counts;
  }, { overdue: 0, timeUnconfirmed: 0 });
}

function classifyPageError(error: unknown): Exclude<SectionErrorKind, null> {
  if (error instanceof OperationsPageExpiredError) return 'expired';
  if (error instanceof OperationsCapacityError) return 'capacity';
  if (error instanceof OperationsPaginationError && error.kind === 'invalid') return 'invalid';
  return 'other';
}

function useOperationsSection<T>(
  endpoint: OperationsEndpoint,
  identify: (row: T) => string,
): OperationsSection<T> {
  const [page, setPage] = useState<OperationsPageState<T> | null>(null);
  const [status, setStatus] = useState<SectionLoadState>('loading');
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorKind, setErrorKind] = useState<SectionErrorKind>(null);
  const [failedAction, setFailedAction] = useState<FailedAction>(null);
  const requestVersion = useRef(0);

  const reload = useCallback(async () => {
    const request = ++requestVersion.current;
    setStatus('loading');
    setLoadingMore(false);
    setErrorKind(null);
    setFailedAction(null);
    try {
      const freshPage = await loadOperationsPage<T>(endpoint, identify);
      if (request !== requestVersion.current) return;
      setPage(freshPage);
      setStatus('success');
    } catch (error) {
      if (request !== requestVersion.current) return;
      setErrorKind(classifyPageError(error));
      setFailedAction('refresh');
      setStatus('error');
    }
  }, [endpoint, identify]);

  const loadMore = useCallback(async () => {
    if (!page?.hasMore || page.nextCursor === null || loadingMore || status === 'loading' || errorKind === 'expired' || errorKind === 'invalid') return;
    const request = ++requestVersion.current;
    setLoadingMore(true);
    setErrorKind(null);
    setFailedAction(null);
    try {
      const nextPage = await loadOperationsPage<T>(endpoint, identify, page);
      if (request !== requestVersion.current) return;
      setPage(nextPage);
      setStatus('success');
    } catch (error) {
      if (request !== requestVersion.current) return;
      setErrorKind(classifyPageError(error));
      setFailedAction('more');
      setStatus('error');
    } finally {
      if (request === requestVersion.current) setLoadingMore(false);
    }
  }, [endpoint, errorKind, identify, loadingMore, page, status]);

  useEffect(() => () => { requestVersion.current += 1; }, []);

  return { page, status, loadingMore, errorKind, failedAction, reload, loadMore };
}

const managementIdentity = (row: Management) => row.id;
const checkoutIdentity = (row: Checkout) => row.order_id;
const auditIdentity = (row: Audit) => row.id;

function listFailureText<T>(section: OperationsSection<T>, label: string): string {
  if (section.errorKind === 'expired') return `${label}的資料快照已更新，請重新讀取整份清單。`;
  if (section.errorKind === 'capacity') return `${label}超過安全讀取上限，暫時無法完整載入；已保留先前成功資料（如有）。`;
  if (section.errorKind === 'invalid') return `${label}分頁資料不一致，請重新讀取整份清單。`;
  if (section.failedAction === 'more') return `${label}載入更多失敗；已保留先前成功資料，可重試。`;
  return section.page
    ? `${label}重新讀取失敗；已保留上次成功資料。`
    : `${label}載入失敗，請重新讀取。`;
}

function summaryFailureText<T>(section: OperationsSection<T>, label: string): string {
  if (section.errorKind === 'capacity') return `${label}資料量達安全讀取上限，暫時無法完整計算。`;
  if (section.errorKind === 'expired') return `${label}資料快照已更新，請重新讀取。`;
  if (section.errorKind === 'invalid') return `${label}分頁資料不一致，請重新讀取。`;
  return `${label}讀取失敗，暫時無法計算。`;
}

function retainedSummaryNote<T>(section: OperationsSection<T>): string {
  if (section.errorKind === 'capacity') return '（已達安全讀取上限，統計僅使用先前成功載入資料）';
  if (section.errorKind === 'expired') return '（快照已更新，統計僅使用先前成功載入資料）';
  if (section.errorKind === 'invalid') return '（分頁資料不一致，統計僅使用先前成功載入資料）';
  return '（重新讀取失敗，統計仍使用上次成功資料）';
}

function SectionProgress<T>({
  section,
  label,
  reload,
  loadMore,
  disabled,
}: {
  section: OperationsSection<T>;
  label: string;
  reload: () => Promise<void>;
  loadMore: () => Promise<void>;
  disabled: boolean;
}) {
  const page = section.page;
  return (
    <div className="flex flex-col gap-2 rounded border p-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        {page ? (
          <p>已載入 {page.rows.length} / {page.total} 筆。</p>
        ) : section.status === 'loading' ? (
          <p role="status">{label}載入中…</p>
        ) : null}
        {section.status === 'loading' && page && <p role="status">重新讀取中，仍顯示上次成功資料。</p>}
        {section.status === 'error' && <p role="alert" className="text-destructive">{listFailureText(section, label)}</p>}
        {section.loadingMore && <p role="status">正在載入更多…</p>}
        {section.status === 'error' && (section.failedAction === 'refresh' || section.errorKind === 'expired' || section.errorKind === 'invalid') && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void reload()}
            disabled={disabled || section.loadingMore}
          >
            重新讀取{label}
          </Button>
        )}
      </div>
      {page?.hasMore && section.errorKind !== 'expired' && section.errorKind !== 'invalid' && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => void loadMore()}
          disabled={disabled || section.loadingMore || section.status === 'loading'}
        >
          載入更多{label}
        </Button>
      )}
    </div>
  );
}

export default function OrderOperationsPage({ onPendingCountChange }: {
  onPendingCountChange?: (count: number | undefined) => void;
}) {
  const [activeTab, setActiveTab] = useState(0);
  const managementList = useOperationsSection('/api/orders/pending', managementIdentity);
  const checkoutList = useOperationsSection('/api/checkouts/pending', checkoutIdentity);
  const auditList = useOperationsSection('/api/orders/audit', auditIdentity);
  const [actionError, setActionError] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<{
    url: string;
    body: Record<string, string>;
    orderId: string;
    label: string;
  } | null>(null);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const management = managementList.page?.rows ?? [];
  const checkouts = checkoutList.page?.rows ?? [];
  const audit = auditList.page?.rows ?? [];
  const listsBusy = [managementList, checkoutList, auditList].some((list) => list.status === 'loading' || list.loadingMore);
  const busy = actionBusy || listsBusy;

  const pendingCount = managementList.status === 'success' && checkoutList.status === 'success'
    && managementList.page && checkoutList.page
    ? managementList.page.total + checkoutList.page.total : undefined;
  useEffect(() => {
    if (managementList.status === 'error' || checkoutList.status === 'error' || pendingCount !== undefined) {
      onPendingCountChange?.(pendingCount);
    }
  }, [managementList.status, checkoutList.status, pendingCount, onPendingCountChange]);

  const tabs = [
    { id: 'management', label: '管理', list: managementList },
    { id: 'checkouts', label: '下單／通知', list: checkoutList },
    { id: 'audit', label: '紀錄', list: auditList },
  ];

  const load = useCallback(async () => {
    setActionError('');
    await Promise.all([managementList.reload(), checkoutList.reload(), auditList.reload()]);
  }, [auditList.reload, checkoutList.reload, managementList.reload]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), CLOCK_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const requestAction = (url: string, body: Record<string, string>, orderId: string, label: string) => {
    setActionError('');
    setPendingAction({ url, body, orderId, label });
  };

  const executeAction = async (reason: string) => {
    if (!pendingAction) return;
    const { url, body, orderId } = pendingAction;

    setActionBusy(true);
    setActionError('');
    try {
      const response = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, reason }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || '結果仍待核對');
      setPendingAction(null);
      clearResolvedOperation(orderId);
      window.dispatchEvent(new Event('orders:reload'));
      await load();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '結果尚待確認');
      setPendingAction(null);
    } finally {
      setActionBusy(false);
    }
  };

  const managementAge = managementList.page ? countPendingAge(management, clockNow) : null;
  const checkoutAge = checkoutList.page ? countPendingAge(checkouts, clockNow) : null;
  const smsBudgetSkipped = checkoutList.page
    ? checkouts.filter((item) => item.sms_state === 'budget_skipped').length
    : null;
  const smsUncertain = checkoutList.page
    ? checkouts.filter((item) => item.sms_state === 'uncertain' || item.sms_state === 'attempting'
      || (item.phase === 'order_written' && ['skipped', 'not_attempted'].includes(item.sms_state))).length
    : null;
  const customerSyncPending = checkoutList.page
    ? checkouts.filter((item) => item.customer_pending).length
    : null;
  const stockConfirmationPending = checkoutList.page
    ? checkouts.filter((item) => item.stock_pending).length
    : null;
  const missingPrimary = checkoutList.page
    ? checkouts.filter((item) => !item.primary_present).length
    : null;
  const managementComplete = managementList.page !== null && !managementList.page.hasMore
    && managementList.status === 'success' && !managementList.loadingMore;
  const checkoutsComplete = checkoutList.page !== null && !checkoutList.page.hasMore
    && checkoutList.status === 'success' && !checkoutList.loadingMore;
  const auditComplete = auditList.page !== null && !auditList.page.hasMore
    && auditList.status === 'success' && !auditList.loadingMore;
  const noPendingAlerts = managementComplete && checkoutsComplete && auditComplete
    && managementAge !== null && checkoutAge !== null
    && managementAge.overdue === 0 && managementAge.timeUnconfirmed === 0
    && checkoutAge.overdue === 0 && checkoutAge.timeUnconfirmed === 0
    && smsBudgetSkipped === 0 && smsUncertain === 0
    && customerSyncPending === 0 && stockConfirmationPending === 0 && missingPrimary === 0;

  return (
    <section className="mx-auto max-w-7xl space-y-4 py-1 sm:py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold sm:text-2xl">待辦對帳與操作紀錄</h1>
        <Button className="h-11 self-start sm:self-auto" onClick={() => void load()} disabled={busy}>
          重新讀取
        </Button>
      </div>

      <section
        aria-label="後台提醒摘要"
        aria-live="polite"
        role="status"
        data-testid="operations-alert-summary"
        className="space-y-1.5 rounded-lg border border-border bg-card p-3 text-sm shadow-xs sm:p-4"
      >
        <h2 className="font-semibold">後台提醒</h2>
        <p className="text-xs text-muted-foreground">只統計已載入的項目。超過 30 分鐘會提醒你核對，不影響出貨期限。</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="space-y-1 rounded-md bg-muted/50 p-3">
            {managementList.page ? (
              <>
                <p className="font-semibold">管理操作逾時：{managementAge?.overdue} 筆</p>
                <p className="text-xs text-muted-foreground">時間待確認：{managementAge?.timeUnconfirmed} 筆 · 已讀 {managementList.page.rows.length} / {managementList.page.total} 筆</p>
                {managementList.status === 'error' && <p>{retainedSummaryNote(managementList)}</p>}
              </>
            ) : managementList.status === 'loading' ? (
              <p>管理操作摘要載入中…</p>
            ) : managementList.status === 'error' ? (
              <p>{summaryFailureText(managementList, '管理操作摘要')}</p>
            ) : null}
          </div>
          <div className="space-y-1 rounded-md bg-muted/50 p-3">
            {checkoutList.page ? (
              <>
                <p className="font-semibold">下單／通知逾時：{checkoutAge?.overdue} 筆</p>
                <p className="text-xs text-muted-foreground">時間待確認：{checkoutAge?.timeUnconfirmed} 筆 · 已讀 {checkoutList.page.rows.length} / {checkoutList.page.total} 筆</p>
                <div className="grid grid-cols-2 gap-1 text-xs">
                  <span>客戶同步待辦：{customerSyncPending} 筆</span>
                  <span>庫存確認待辦：{stockConfirmationPending} 筆</span>
                  <span>主表資料待核對：{missingPrimary} 筆</span>
                  <span>簡訊額度略過：{smsBudgetSkipped} 筆</span>
                  <span>簡訊結果待核對：{smsUncertain} 筆</span>
                </div>
                {checkoutList.status === 'error' && <p>{retainedSummaryNote(checkoutList)}</p>}
              </>
            ) : checkoutList.status === 'loading' ? (
              <p>下單／通知摘要載入中…</p>
            ) : checkoutList.status === 'error' ? (
              <p>{summaryFailureText(checkoutList, '下單／通知摘要')}</p>
            ) : null}
          </div>
        </div>
        {(managementList.page?.hasMore || checkoutList.page?.hasMore || auditList.page?.hasMore) && (
          <p role="status">尚有未載入項目；提醒摘要目前不是全量。</p>
        )}
        {(managementList.loadingMore || checkoutList.loadingMore || auditList.loadingMore) && (
          <p role="status">正在載入更多資料；提醒摘要尚未完成更新。</p>
        )}
        {noPendingAlerts && (
          <p>已完整載入管理及下單／通知清單，目前沒有逾時或簡訊待核對事項。</p>
        )}
      </section>

      {actionError && <p role="alert" className="text-destructive">操作失敗：{actionError}</p>}
      <p className="text-sm text-muted-foreground">結果不明時請先核對訂單表，系統不會自動補寫或重寄。備註可直接在表內修改。</p>
      <div role="tablist" aria-label="對帳清單" className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
        {tabs.map(({ id, label, list }, index) => (
          <button
            type="button"
            key={id}
            id={`tab-${id}`}
            role="tab"
            aria-controls={`panel-${id}`}
            aria-selected={activeTab === index}
            tabIndex={activeTab === index ? 0 : -1}
            className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-md text-sm font-medium aria-selected:bg-card aria-selected:shadow-sm sm:flex-row sm:gap-2"
            onClick={() => setActiveTab(index)}
            onKeyDown={(event) => {
              const next = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length,
                Home: 0, End: tabs.length - 1 }[event.key];
              if (next === undefined) return;
              event.preventDefault();
              setActiveTab(next);
              document.getElementById(`tab-${tabs[next].id}`)?.focus();
            }}
          >
            {label}
            <span className="text-xs tabular-nums text-muted-foreground">
              {list.status === 'error' ? '讀取失敗' : list.status === 'loading' ? '讀取中' : `${list.page?.total} 筆`}
            </span>
          </button>
        ))}
      </div>

      <section role="tabpanel" tabIndex={0} hidden={activeTab !== 0} id="panel-management" aria-labelledby="tab-management" className="space-y-2">
        <h2 id="management-title" className="text-xl font-semibold">管理操作待確認</h2>
        {managementList.status === 'success' && management.length === 0 && managementList.page?.hasMore === false && (
          <p>目前沒有待確認的管理操作。</p>
        )}
        {management.map(item => <ManagementCard key={item.id} item={item} busy={busy} requestAction={requestAction} />)}
        <SectionProgress
          section={managementList}
          label="管理操作"
          reload={managementList.reload}
          loadMore={managementList.loadMore}
          disabled={actionBusy}
        />
      </section>

      <section role="tabpanel" tabIndex={0} hidden={activeTab !== 1} id="panel-checkouts" aria-labelledby="tab-checkouts" className="space-y-2">
        <h2 id="checkouts-title" className="text-xl font-semibold">下單／通知待辦</h2>
        {checkoutList.status === 'success' && checkouts.length === 0 && checkoutList.page?.hasMore === false && (
          <p>目前沒有下單或通知待辦。</p>
        )}
        {checkouts.map(item => <CheckoutCard key={item.order_id} item={item} busy={busy} requestAction={requestAction} />)}
        <SectionProgress
          section={checkoutList}
          label="下單／通知"
          reload={checkoutList.reload}
          loadMore={checkoutList.loadMore}
          disabled={actionBusy}
        />
      </section>

      <section role="tabpanel" tabIndex={0} hidden={activeTab !== 2} id="panel-audit" aria-labelledby="tab-audit" className="space-y-2">
        <h2 id="audit-title" className="text-xl font-semibold">最近操作紀錄（近 21 天）</h2>
        <p className="text-sm text-muted-foreground">只顯示近 21 天的紀錄。操作與稽核資料不會自動刪除。</p>
        {auditList.status === 'success' && audit.length === 0 && auditList.page?.hasMore === false && (
          <p>目前沒有操作紀錄。</p>
        )}
        {audit.map(item => <AuditCard key={item.id} item={item} />)}
        <SectionProgress
          section={auditList}
          label="操作紀錄"
          reload={auditList.reload}
          loadMore={auditList.loadMore}
          disabled={actionBusy}
        />
      </section>

      <ReconcileReasonDialog
        open={Boolean(pendingAction)}
        actionLabel={pendingAction?.label || ''}
        orderId={pendingAction?.orderId || ''}
        busy={actionBusy}
        onCancel={() => setPendingAction(null)}
        onSubmit={(reason) => void executeAction(reason)}
      />
    </section>
  );
}
