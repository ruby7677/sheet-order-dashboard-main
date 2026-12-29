import { countDashboardOrderDates } from './DashboardCalendar';
import type { DashboardStats } from '../types';
import { ApiError } from '../types';

export interface D1DashboardStats extends DashboardStats {
  paymentBreakdown: {
    paid: number;
    unpaid: number;
    partial: number;
  };
  linkedCustomers: number;
  invalidPhoneOrders: number;
  missingDueDateOrders: number;
  source: 'd1';
}

export class D1DashboardService {
  private db: D1Database;

  constructor(db: D1Database) {
    if (!db) {
      throw new ApiError(503, '訂單資料庫尚未配置', 'ORDER_STORAGE_MISSING');
    }
    this.db = db;
  }

  async getDashboardStats(now: Date = new Date()): Promise<D1DashboardStats> {
    const [statusPaymentRes, datedOrdersRes, linkedCustRes, invalidPhoneRes, missingDueRes] = await Promise.all([
      this.db
        .prepare(
          `SELECT status, payment_status, order_type, COUNT(*) AS cnt
           FROM orders
           WHERE lifecycle_state = 'active'
           GROUP BY status, payment_status, order_type`,
        )
        .all<{ status: string; payment_status: string; order_type: string; cnt: number }>(),
      this.db
        .prepare(
          `SELECT created_at
           FROM orders
           WHERE lifecycle_state = 'active'
             AND created_at_precision != 'unknown'`,
        )
        .all<{ created_at: string }>(),
      this.db.prepare('SELECT COUNT(*) AS cnt FROM customers').first<{ cnt: number }>(),
      this.db.prepare('SELECT COUNT(*) AS cnt FROM orders WHERE customer_id IS NULL').first<{ cnt: number }>(),
      this.db
        .prepare("SELECT COUNT(*) AS cnt FROM orders WHERE lifecycle_state = 'active' AND due_date IS NULL")
        .first<{ cnt: number }>(),
    ]);

    const { todayOrders, weekOrders } = countDashboardOrderDates(
      datedOrdersRes.results.map((r) => r.created_at),
      now,
    );

    let totalOrders = 0;
    let pendingOrders = 0;
    let completedOrders = 0;
    const statusBreakdown = {
      confirming: 0,
      processing: 0,
      shipping: 0,
      delivered: 0,
      cancelled: 0,
      completed: 0,
      pending: 0,
    };
    const paymentBreakdown = {
      paid: 0,
      unpaid: 0,
      partial: 0,
    };

    for (const row of statusPaymentRes.results) {
      const count = Number(row.cnt ?? 0);
      if (count <= 0) continue;
      totalOrders += count;

      switch (row.status) {
        case '訂單確認中':
          statusBreakdown.confirming += count;
          statusBreakdown.pending += count;
          pendingOrders += count;
          break;
        case '已抄單':
          statusBreakdown.processing += count;
          statusBreakdown.pending += count;
          pendingOrders += count;
          break;
        case '已出貨':
          statusBreakdown.shipping += count;
          statusBreakdown.completed += count;
          completedOrders += count;
          break;
        case '已送達':
          statusBreakdown.delivered += count;
          statusBreakdown.completed += count;
          completedOrders += count;
          break;
        case '取消訂單':
          statusBreakdown.cancelled += count;
          completedOrders += count;
          break;
        default:
          pendingOrders += count;
          break;
      }

      if (row.order_type !== 'reship') {
        switch (row.payment_status) {
          case '已收費':
          case '已付款':
            paymentBreakdown.paid += count;
            break;
          case '未全款':
          case '部分付款':
            paymentBreakdown.partial += count;
            break;
          default:
            paymentBreakdown.unpaid += count;
            break;
        }
      }
    }

    const linkedCustomers = Number(linkedCustRes?.cnt ?? 0);
    const invalidPhoneOrders = Number(invalidPhoneRes?.cnt ?? 0);
    const missingDueDateOrders = Number(missingDueRes?.cnt ?? 0);

    return {
      todayOrders,
      weekOrders,
      pendingOrders,
      completedOrders,
      totalOrders,
      totalCustomers: linkedCustomers + invalidPhoneOrders,
      linkedCustomers,
      invalidPhoneOrders,
      missingDueDateOrders,
      statusBreakdown,
      paymentBreakdown,
      dailyStats: [],
      source: 'd1',
    };
  }
}
