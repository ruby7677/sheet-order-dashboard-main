import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { MapPin, Phone, Save, RefreshCw } from 'lucide-react';
import {
  D1ApiError,
  fetchD1CustomerDetail,
  updateD1Customer,
  type D1CustomerDetailData,
} from '@/services/d1AdminService';
import { formatOrderDate } from '@/services/customerService';
import { useToast } from '@/hooks/use-toast';

interface D1CustomerDetailPanelProps {
  customerId: string;
  onUpdated?: () => void;
}

const formatTwd = (cents: number | null | undefined): string => {
  if (typeof cents !== 'number' || !Number.isFinite(cents)) return '—';
  return `NT$ ${Math.round(cents / 100).toLocaleString('zh-TW')}`;
};

const D1CustomerDetailPanel: React.FC<D1CustomerDetailPanelProps> = ({ customerId, onUpdated }) => {
  const { toast } = useToast();
  const [detail, setDetail] = useState<D1CustomerDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [latestName, setLatestName] = useState('');
  const [contactMethod, setContactMethod] = useState('');
  const [socialAccount, setSocialAccount] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [staleConflict, setStaleConflict] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    setStaleConflict(false);
    try {
      const data = await fetchD1CustomerDetail(customerId, { page_size: 20 });
      setDetail(data);
      setLatestName(data.customer.latest_name);
      setContactMethod(data.customer.contact_method);
      setSocialAccount(data.customer.social_account);
      setTagsText(data.customer.tags.join(', '));
      setInternalNote(data.customer.internal_note);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '客戶詳情載入失敗');
    } finally {
      setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const handleLoadMoreOrders = async () => {
    if (!detail?.orders_pagination.has_more || !detail.orders_pagination.next_cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await fetchD1CustomerDetail(customerId, {
        page_size: 20,
        cursor: detail.orders_pagination.next_cursor,
      });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              orders: [...prev.orders, ...next.orders],
              orders_pagination: next.orders_pagination,
            }
          : next,
      );
    } catch (err) {
      toast({
        title: '載入更多訂單失敗',
        description: err instanceof Error ? err.message : '請稍後再試',
        variant: 'destructive',
      });
    } finally {
      setLoadingMore(false);
    }
  };

  const handleSave = async () => {
    if (!detail || saving) return;
    setSaving(true);
    setSaveError('');
    setStaleConflict(false);
    try {
      const tags = tagsText
        .split(/[,，、]/)
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await updateD1Customer(detail.customer.id, {
        expected_revision: detail.customer.revision,
        latest_name: latestName.trim() || undefined,
        contact_method: contactMethod.trim(),
        social_account: socialAccount.trim(),
        tags,
        internal_note: internalNote,
      });
      setDetail((prev) => (prev ? { ...prev, customer: res.customer } : prev));
      setTagsText(res.customer.tags.join(', '));
      toast({ title: '客戶資料已儲存', description: `版本已更新至 v${res.customer.revision}` });
      onUpdated?.();
    } catch (err) {
      if (err instanceof D1ApiError && err.code === 'STALE_CUSTOMER') {
        setStaleConflict(true);
      }
      setSaveError(err instanceof Error ? err.message : '儲存客戶資料失敗');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <p className="py-6 text-center text-sm text-muted-foreground">載入客戶詳情中…</p>;
  }
  if (loadError || !detail) {
    return (
      <div className="space-y-2 py-4 text-center text-sm">
        <p role="alert" className="text-destructive">{loadError || '無法載入客戶資料'}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void loadDetail()}>重新載入</Button>
      </div>
    );
  }

  const { customer, stats, frequent_addresses, orders, orders_pagination } = detail;

  return (
    <div className="space-y-5 text-sm">
      {/* 拆分統計 */}
      <section aria-label="客戶消費統計" className="space-y-2">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-lg border bg-muted/30 p-2.5">
            <div className="text-xs text-muted-foreground">正式訂單數</div>
            <div className="text-lg font-bold tabular-nums">{stats.verified_order_count}</div>
          </div>
          <div className="rounded-lg border bg-muted/30 p-2.5">
            <div className="text-xs text-muted-foreground">歷史匯入單</div>
            <div className="text-lg font-bold tabular-nums">
              {stats.legacy_order_count}
              {stats.legacy_unknown_count > 0 && (
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  （+{stats.legacy_unknown_count} 狀態不明）
                </span>
              )}
            </div>
          </div>
          <div className="rounded-lg border bg-muted/30 p-2.5">
            <div className="text-xs text-muted-foreground">累計實收</div>
            <div className="text-lg font-bold tabular-nums">{formatTwd(stats.exact_revenue_cents)}</div>
          </div>
          <div className="rounded-lg border bg-muted/30 p-2.5">
            <div className="text-xs text-muted-foreground">平均客單價（AOV）</div>
            <div className="text-lg font-bold tabular-nums">{formatTwd(stats.aov_cents)}</div>
          </div>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>補寄次數：{stats.reship_order_count} 次</span>
          {stats.exact_revenue_since && (
            <span>實收統計起算：{formatOrderDate(stats.exact_revenue_since)}</span>
          )}
          <span className="inline-flex items-center gap-1 font-mono">
            <Phone className="h-3 w-3" />
            {customer.display_phone}（{customer.normalized_phone}）
          </span>
        </div>
      </section>

      {/* 常用地址／門市 */}
      {frequent_addresses.length > 0 && (
        <section className="space-y-2">
          <h4 className="flex items-center gap-1.5 font-semibold">
            <MapPin className="h-4 w-4 text-muted-foreground" />
            常用配送地址／7-11 門市
          </h4>
          <div className="space-y-1.5">
            {frequent_addresses.map((addr, idx) => (
              <div key={idx} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card px-3 py-2 text-xs">
                <div className="min-w-0">
                  <Badge variant="outline" className="mr-1.5 text-[10px]">{addr.delivery_method}</Badge>
                  <span>{addr.delivery_address || `${addr.store_name} ${addr.store_id}`.trim()}</span>
                </div>
                <span className="shrink-0 text-muted-foreground tabular-nums">使用 {addr.use_count} 次</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <Separator />

      {/* 標籤與內部備註編輯（帶 expected_revision 樂觀鎖） */}
      <section aria-label="編輯客戶標籤與內部備註" className="space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="font-semibold">客戶檔案與內部備註</h4>
          <span className="font-mono text-xs text-muted-foreground">v{customer.revision}</span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="d1-cust-name">客戶姓名</Label>
            <Input id="d1-cust-name" value={latestName} onChange={(e) => setLatestName(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="d1-cust-contact">聯絡管道</Label>
            <Input id="d1-cust-contact" value={contactMethod} onChange={(e) => setContactMethod(e.target.value)} placeholder="LINE / FB / 電話" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="d1-cust-social">社群帳號</Label>
            <Input id="d1-cust-social" value={socialAccount} onChange={(e) => setSocialAccount(e.target.value)} />
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="d1-cust-tags">客戶標籤（以逗號分隔）</Label>
          <Input id="d1-cust-tags" value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="例如：熟客, 節慶團購, 少油" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="d1-cust-note">長期內部備註（不對客顯示）</Label>
          <Input id="d1-cust-note" value={internalNote} onChange={(e) => setInternalNote(e.target.value)} maxLength={2000} />
        </div>
        {saveError && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
            <span>{saveError}</span>
            {staleConflict && (
              <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => void loadDetail()}>
                <RefreshCw className="mr-1 h-3 w-3" /> 重新載入最新資料
              </Button>
            )}
          </div>
        )}
        <div className="flex justify-end">
          <Button type="button" size="sm" disabled={saving} onClick={() => void handleSave()}>
            <Save className="mr-1.5 h-4 w-4" />
            {saving ? '儲存中…' : '儲存客戶資料'}
          </Button>
        </div>
      </section>

      <Separator />

      {/* 歷史訂單鍵集分頁 */}
      <section aria-label="D1 歷史訂單" className="space-y-2">
        <h4 className="font-semibold">歷史訂單（已載入 {orders.length} 筆）</h4>
        {orders.length === 0 ? (
          <p className="py-3 text-center text-muted-foreground">尚無訂單紀錄</p>
        ) : (
          <div className="space-y-2">
            {orders.map((o) => (
              <article key={String(o.id)} className="space-y-1 rounded-lg border bg-muted/20 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-semibold">{String(o.orderNumber || o.order_number || '')}</span>
                    {o.order_type === 'reship' && <Badge variant="secondary">補寄單</Badge>}
                    {o.order_type === 'legacy_import' && <Badge variant="outline">歷史匯入</Badge>}
                    {o.lifecycle_state === 'archived' && <Badge variant="outline">已封存</Badge>}
                  </div>
                  <span className="text-muted-foreground">
                    {String(o.status || '')} · {typeof o.total_cents === 'number' ? formatTwd(o.total_cents) : '金額未確認'}
                  </span>
                </div>
                {o.items && <p>{String(o.items)}</p>}
                <div className="flex flex-wrap gap-3 text-muted-foreground">
                  {o.dueDate && <span>到貨日：{String(o.dueDate)}</span>}
                  {o.createdAt && <span>建單：{String(o.createdAt)}</span>}
                </div>
              </article>
            ))}
          </div>
        )}
        {orders_pagination.has_more && (
          <div className="pt-1 text-center">
            <Button type="button" variant="outline" size="sm" disabled={loadingMore} onClick={() => void handleLoadMoreOrders()}>
              {loadingMore ? '載入中…' : '載入更多歷史訂單'}
            </Button>
          </div>
        )}
      </section>
    </div>
  );
};

export default D1CustomerDetailPanel;
