import { Button } from '@/components/ui/button';

export interface Management {
  id: string;
  order_id: string;
  kind: string;
  actor: string;
  created_at: string;
  phase: string;
}

export interface Checkout {
  order_id: string;
  customer_name: string;
  phone_tail: string;
  created_at: string;
  phase: string;
  customer_pending: boolean;
  stock_pending: boolean;
  sms_state: string;
  sms_reason: string;
  primary_present: boolean;
}

export interface Audit extends Management {
  before_fields: string;
  after_fields: string;
  resolved_by?: string;
  resolution_reason?: string;
}

const labels: Record<string, string> = {
  items: '商品與金額',
  status: '訂單狀態',
  payment: '款項狀態',
  delete: '刪除存檔',
  pricing: '確認成交單價',
};

const columnLabels: Record<string, string> = {
  '8': '商品',
  '9': '金額',
  '14': '訂單狀態',
  '15': '款項狀態',
  '17': '存檔時間',
};

function fieldText(json: string, before = false): string {
  try {
    const value = JSON.parse(json);
    const fields = value.fields;
    return Object.entries(fields || {})
      .map(([key, item]) => `${columnLabels[key] || key}：${String(item)}`)
      .join('；') || (before ? '原成交單價紀錄' : '成交單價已確認');
  } catch {
    return '紀錄需核對';
  }
}

const when = (value: string) => Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })
  : '時間待確認';

interface Action {
  action: string;
  label: string;
  reason: string;
  disabled?: boolean;
}

const D1_SUBMITTING_WAIT_MS = 10 * 60 * 1000;

interface CardProps {
  busy: boolean;
  requestAction: (url: string, body: Record<string, string>, orderId: string, label: string) => void;
}

function PendingCard({ title, orderId, actions, busy, onChoose }: {
  title: string;
  orderId: string;
  actions: Action[];
  busy: boolean;
  onChoose: (item: Action) => void;
}) {
  const [primary, ...others] = actions;
  return (
    <article className="space-y-2 rounded-lg border bg-card p-4 text-sm">
      <h3 className="break-words font-semibold">{title}</h3>
      <p>{primary?.reason ?? '找不到對應的訂單，請先核對訂單表。系統不會自動重建或回補庫存。'}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        {primary && (
          <Button className="h-11" disabled={busy || Boolean(primary.disabled)} onClick={() => onChoose(primary)}>
            {primary.label}
          </Button>
        )}
        <details className="min-w-0 flex-1">
          <summary className="min-h-11 cursor-pointer py-3 text-muted-foreground">
            {others.length ? '其他處理方式與訂單識別碼' : '查看訂單識別碼'}
          </summary>
          <p className="break-all font-mono text-xs text-muted-foreground">{orderId}</p>
          {others.map((item) => (
            <div key={item.action} className="mt-2 space-y-2 border-t pt-2">
              <p>{item.reason}</p>
              <Button variant="outline" className="h-11 w-full sm:w-auto" disabled={busy} onClick={() => onChoose(item)}>
                {item.label}
              </Button>
            </div>
          ))}
        </details>
      </div>
    </article>
  );
}

const managementActions = [
  { action: 'confirm', label: '已寫入，確認完成', reason: '請先比對訂單表，確認變更是否已儲存。' },
  { action: 'abandon', label: '未寫入，撤回操作', reason: '只有在確認訂單表未變更時，才能撤回這次操作。' },
];

export function ManagementCard({ item, busy, requestAction }: CardProps & { item: Management }) {
  return (
    <PendingCard
      title={`${labels[item.kind] || item.kind}｜${when(item.created_at)}｜${item.actor}`}
      orderId={item.order_id}
      actions={managementActions}
      busy={busy}
      onChoose={({ action, label }) => requestAction('/api/orders/reconcile', { operation_id: item.id, action }, item.order_id, label)}
    />
  );
}

function checkoutActions(item: Checkout): Action[] {
  if (!item.primary_present) {
    if (item.phase === 'order_written') {
      return [{
        action: 'close_missing_primary', label: '核對舊紀錄並結案',
        reason: '訂單表找不到這筆訂單，可能已被刪除。請先查舊紀錄，系統不會自動重建或回補庫存。',
      }];
    }
    if (item.phase === 'd1_submitting') {
      const createdTs = Date.parse(item.created_at || '');
      const waitRemainingMs = Number.isFinite(createdTs) ? createdTs + D1_SUBMITTING_WAIT_MS - Date.now() : 0;
      const waiting = waitRemainingMs > 0;
      const remainMin = Math.max(1, Math.ceil(waitRemainingMs / 60000));
      return [{
        action: 'close_missing_primary',
        label: '確認未寫入並結案',
        disabled: waiting,
        reason: waiting
          ? `D1 主庫尚查無此單，為避免仍在寫入途中的競態，需等待送出滿 10 分鐘後才可結案（約剩 ${remainMin} 分鐘）。`
          : 'D1 主庫找不到這筆下單紀錄，可能送出途中中斷未寫入；請確認後結案，系統不會自動補建單。',
      }];
    }
    return [];
  }

  const actions: Action[] = [];
  if (item.customer_pending) actions.push({
    action: 'retry_customer', label: '重試同步客戶資料', reason: '客戶資料還沒同步完成，請先核對客戶名單。',
  });
  if (item.stock_pending) actions.push({
    action: 'confirm_stock', label: '完成庫存確認', reason: '庫存還沒確認，請先核對這筆訂單的品項與數量。',
  });
  if (item.sms_state === 'budget_skipped') actions.push({
    action: 'retry_budget_sms', label: '額度允許後送出簡訊', reason: '簡訊額度不足，尚未通知顧客。請先確認可用額度。',
  });
  if (item.phase === 'order_written' && ['uncertain', 'attempting', 'not_attempted', 'skipped'].includes(item.sms_state)) {
    actions.push({
      action: 'close_sms_unresolved', label: '已核對簡訊紀錄並結案',
      reason: item.sms_state === 'skipped' || item.sms_state === 'not_attempted'
        ? '簡訊未送出，請先聯絡顧客確認，再結案。'
        : '簡訊結果不明，請先查詢簡訊商紀錄或聯絡顧客，避免重複發送。',
    });
  }
  actions.push({ action: 'confirm_existing', label: '確認訂單已寫入', reason: '請比對訂單表，確認這筆訂單已完整儲存。' });
  return actions;
}

export function CheckoutCard({ item, busy, requestAction }: CardProps & { item: Checkout }) {
  return (
    <PendingCard
      title={`${item.customer_name}｜電話末四碼 ${item.phone_tail}｜${when(item.created_at)}`}
      orderId={item.order_id}
      actions={checkoutActions(item)}
      busy={busy}
      onChoose={({ action, label }) => requestAction('/api/checkouts/reconcile', { order_id: item.order_id, action }, item.order_id, label)}
    />
  );
}

export function AuditCard({ item }: { item: Audit }) {
  return (
    <article className="space-y-1 break-words rounded-lg border bg-card p-4 text-sm">
      <h3 className="font-medium">{when(item.created_at)}｜{item.actor}｜{labels[item.kind] || item.kind}｜{item.phase === 'completed' ? '完成' : item.phase === 'rejected' ? '撤回' : '待核對'}</h3>
      <p className="text-muted-foreground">原值：{fieldText(item.before_fields, true)}</p>
      <p>新值：{fieldText(item.after_fields)}</p>
      {item.resolution_reason && <p className="text-xs text-muted-foreground">原因：{item.resolution_reason}｜核對者：{item.resolved_by}</p>}
    </article>
  );
}
