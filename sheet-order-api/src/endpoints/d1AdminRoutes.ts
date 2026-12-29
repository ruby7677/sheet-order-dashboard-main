import type { Context, Next } from 'hono';
import { CacheService } from '../services/CacheService';
import { duplicateQuerySchema } from '../services/ManualOrderContract';
import { parseCalendarDateKey } from '../../../src/utils/deliveryPeriod';
import { OrderConflict } from '../services/OrderContract';
import { D1AdminConflict } from '../services/D1OrderSchemas';
import { D1OrderReadService } from '../services/D1OrderReadService';
import { D1OrderWriteService } from '../services/D1OrderWriteService';
import { D1OrderDetailsService } from '../services/D1OrderDetailsService';
import { D1OrderPricingService } from '../services/D1OrderPricingService';
import { D1OrderLifecycleService } from '../services/D1OrderLifecycleService';
import { D1CustomerService } from '../services/D1CustomerService';

export interface D1AdminBindings {
  CATALOG_DB: D1Database;
  CACHE_KV?: KVNamespace;
  ORDERS_D1_ENABLED?: string;
  ORDER_WRITE_READY?: string;
}

type D1Context = Context<{ Bindings: D1AdminBindings }>;

export function isD1OrdersEnabled(env: Pick<D1AdminBindings, 'ORDERS_D1_ENABLED'>): boolean {
  return env.ORDERS_D1_ENABLED === '1';
}

function assertD1Enabled(c: D1Context): void {
  if (!isD1OrdersEnabled(c.env)) {
    throw new D1AdminConflict(503, 'D1_ORDERS_NOT_ENABLED', 'D1 訂單管理模式尚未啟用');
  }
}

function assertWriteReady(c: D1Context): void {
  assertD1Enabled(c);
  if (c.env.ORDER_WRITE_READY !== '1') {
    throw new D1AdminConflict(503, 'ORDER_MIGRATION_PENDING', '訂單寫入目前暫停，請稍後再試');
  }
}

async function clearDashboardCache(env: D1AdminBindings): Promise<void> {
  if (!env.CACHE_KV) return;
  await Promise.all(
    ['admin_dashboard_v2', 'admin_dashboard_v2_d1'].map((key) =>
      env.CACHE_KV!.delete(CacheService.generateKey(key)).catch(() => {
        console.error('d1_dashboard_cache_clear_failed');
      }),
    ),
  );
}

export function d1Fail(c: D1Context, error: unknown): Response {
  if (error instanceof D1AdminConflict) {
    return c.json(
      {
        success: false,
        code: error.code,
        message: error.message,
        ...(error.details ? error.details : {}),
      },
      error.status as 400 | 403 | 404 | 409 | 410 | 413 | 429 | 503,
    );
  }
  if (error instanceof OrderConflict) {
    return c.json(
      { success: false, code: error.code, message: error.message },
      error.status as 400 | 403 | 404 | 409 | 410 | 413 | 429 | 503,
    );
  }
  console.error('d1_admin_route_failed');
  return c.json({ success: false, code: 'ORDER_SERVICE_UNAVAILABLE', message: '訂單服務暫時無法完成，請重新載入確認' }, 503);
}

export async function d1ListOrders(c: D1Context): Promise<Response> {
  try {
    assertD1Enabled(c);
    const reader = new D1OrderReadService(c.env.CATALOG_DB, c.env.ORDER_WRITE_READY === '1');
    const result = await reader.listOrders({
      lifecycle: c.req.query('lifecycle'),
      due_from: c.req.query('due_from'),
      due_to: c.req.query('due_to'),
      due: c.req.query('due'),
      status: c.req.query('status'),
      order_type: c.req.query('order_type'),
      search: c.req.query('search'),
      page_size: c.req.query('page_size'),
      cursor: c.req.query('cursor'),
    });
    c.header('Cache-Control', 'no-store');
    return c.json({
      success: true,
      data: result.orders,
      pagination: result.pagination,
      missing_due_date_count: result.missing_due_date_count,
      message: '訂單資料已更新',
    });
  } catch (error) {
    return d1Fail(c, error);
  }
}

export async function d1GetOrderDetail(c: D1Context): Promise<Response> {
  try {
    assertD1Enabled(c);
    const reader = new D1OrderReadService(c.env.CATALOG_DB, c.env.ORDER_WRITE_READY === '1');
    const data = await reader.getOrderDetail(c.req.param('id') || '');
    c.header('Cache-Control', 'no-store');
    return c.json({ success: true, data });
  } catch (error) {
    return d1Fail(c, error);
  }
}

export async function d1FindDuplicateOrders(c: D1Context): Promise<Response> {
  try {
    assertD1Enabled(c);
    const parsed = duplicateQuerySchema.safeParse(await c.req.json().catch(() => null));
    const date = parsed.success ? parseCalendarDateKey(parsed.data.date) : null;
    if (!parsed.success || !date) {
      throw new D1AdminConflict(400, 'INVALID_DUPLICATE_QUERY', '電話或日期格式不正確');
    }
    const reader = new D1OrderReadService(c.env.CATALOG_DB, c.env.ORDER_WRITE_READY === '1');
    const data = await reader.findDuplicateOrders(parsed.data.phone, date);
    c.header('Cache-Control', 'no-store');
    return c.json({ success: true, data });
  } catch (error) {
    return d1Fail(c, error);
  }
}

export async function d1MutateOrder(c: D1Context, kind: 'status' | 'payment' | 'items' | 'pricing'): Promise<Response> {
  try {
    assertWriteReady(c);
    const raw = await c.req.json<Record<string, unknown>>().catch(() => null);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new D1AdminConflict(400, 'INVALID_JSON', '請求主體須為 JSON 物件');
    }
    const actor = c.get('admin').email;
    let result: Record<string, unknown>;
    if (kind === 'pricing') {
      const id = String(raw.id || '');
      const { id: _ignored, ...rest } = raw;
      result = await new D1OrderPricingService(c.env.CATALOG_DB).confirmOrAdjustPricing(id, rest, actor);
    } else {
      const writer = new D1OrderWriteService(c.env.CATALOG_DB);
      result = kind === 'status'
        ? await writer.updateStatus(raw, actor)
        : kind === 'payment'
          ? await writer.updatePayment(raw, actor)
          : await writer.updateItems(raw, actor);
    }
    await clearDashboardCache(c.env);
    return c.json(result);
  } catch (error) {
    return d1Fail(c, error);
  }
}

export async function d1UpdateOrderDetails(c: D1Context): Promise<Response> {
  try {
    assertWriteReady(c);
    const raw = await c.req.json().catch(() => null);
    const result = await new D1OrderDetailsService(c.env.CATALOG_DB).updateDetails(c.req.param('id') || '', raw, c.get('admin').email);
    await clearDashboardCache(c.env);
    return c.json(result);
  } catch (error) {
    return d1Fail(c, error);
  }
}

export async function d1PricingOrder(c: D1Context): Promise<Response> {
  try {
    assertWriteReady(c);
    const raw = await c.req.json().catch(() => null);
    const result = await new D1OrderPricingService(c.env.CATALOG_DB).confirmOrAdjustPricing(c.req.param('id') || '', raw, c.get('admin').email);
    await clearDashboardCache(c.env);
    return c.json(result);
  } catch (error) {
    return d1Fail(c, error);
  }
}

export async function d1CreateReshipOrder(c: D1Context): Promise<Response> {
  try {
    assertWriteReady(c);
    const raw = await c.req.json().catch(() => null);
    const result = await new D1OrderLifecycleService(c.env.CATALOG_DB).createReshipOrder(c.req.param('id') || '', raw, c.get('admin').email);
    await clearDashboardCache(c.env);
    return c.json(result, result.reused ? 200 : 201);
  } catch (error) {
    return d1Fail(c, error);
  }
}

export async function d1ArchiveOrders(c: D1Context): Promise<Response> {
  try {
    assertWriteReady(c);
    const raw = await c.req.json().catch(() => null);
    const result = await new D1OrderLifecycleService(c.env.CATALOG_DB).archiveOrders(raw, c.get('admin').email);
    await clearDashboardCache(c.env);
    return c.json(result);
  } catch (error) {
    return d1Fail(c, error);
  }
}

export async function d1UnarchiveOrder(c: D1Context): Promise<Response> {
  try {
    assertWriteReady(c);
    const raw = await c.req.json().catch(() => null);
    const result = await new D1OrderLifecycleService(c.env.CATALOG_DB).unarchiveOrder(c.req.param('id') || '', raw, c.get('admin').email);
    await clearDashboardCache(c.env);
    return c.json(result);
  } catch (error) {
    return d1Fail(c, error);
  }
}

export async function d1ListCustomersOrNext(c: D1Context, next: Next): Promise<Response | void> {
  if (!isD1OrdersEnabled(c.env)) return next();
  try {
    const svc = new D1CustomerService(c.env.CATALOG_DB, c.env.ORDER_WRITE_READY === '1');
    const result = await svc.listCustomers({
      tab: c.req.query('tab'),
      search: c.req.query('search'),
      tag: c.req.query('tag'),
      page_size: c.req.query('page_size'),
      cursor: c.req.query('cursor'),
    });
    c.header('Cache-Control', 'no-store');
    return c.json({ success: true, ...result });
  } catch (error) {
    return d1Fail(c, error);
  }
}

export async function d1CustomerOrdersByPhoneOrNext(c: D1Context, next: Next): Promise<Response | void> {
  if (!isD1OrdersEnabled(c.env)) return next();
  try {
    const phone = c.req.query('phone');
    if (!phone) throw new D1AdminConflict(400, 'MISSING_PHONE', '缺少必要參數：phone');
    const svc = new D1CustomerService(c.env.CATALOG_DB, c.env.ORDER_WRITE_READY === '1');
    const data = await svc.listOrdersByPhone(phone);
    c.header('Cache-Control', 'no-store');
    return c.json({ success: true, data });
  } catch (error) {
    return d1Fail(c, error);
  }
}

export async function d1GetCustomerDetail(c: D1Context): Promise<Response> {
  try {
    assertD1Enabled(c);
    const svc = new D1CustomerService(c.env.CATALOG_DB, c.env.ORDER_WRITE_READY === '1');
    const data = await svc.getCustomerDetail(c.req.param('id') || '', {
      page_size: c.req.query('page_size'),
      cursor: c.req.query('cursor'),
    });
    c.header('Cache-Control', 'no-store');
    return c.json({ success: true, ...data });
  } catch (error) {
    return d1Fail(c, error);
  }
}

export async function d1UpdateCustomer(c: D1Context): Promise<Response> {
  try {
    assertWriteReady(c);
    const raw = await c.req.json().catch(() => null);
    const svc = new D1CustomerService(c.env.CATALOG_DB, c.env.ORDER_WRITE_READY === '1');
    const result = await svc.updateCustomer(c.req.param('id') || '', raw);
    return c.json(result);
  } catch (error) {
    return d1Fail(c, error);
  }
}
