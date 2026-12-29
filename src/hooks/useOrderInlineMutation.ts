import { useCallback, useEffect, useRef, useState } from 'react';
import type { Order, OrderStatus, PaymentStatus } from '@/types/order';
import {
  clearOrderCache,
  updateOrderPaymentStatus,
  updateOrderStatus,
} from '@/services/orderService';
import {
  OrderMutationError,
  getPendingOperation,
  hasPendingOperation,
  retryPendingInlineOperation,
} from '@/services/orderMutations';
import { useOrderChangeConfirmation } from '@/hooks/useOrderChangeConfirmation';
import { useToast } from '@/hooks/use-toast';

export interface InlineBannerNotice {
  id: string;
  orderId: string;
  orderNumber: string;
  kind: 'warning' | 'stale';
  message: string;
}

export interface UnresolvedInlineState {
  unresolved: boolean;
  canRetry: boolean;
  kind?: 'status' | 'payment';
  targetValue?: string;
}

export type InlineUpdatingField = 'status' | 'payment' | 'retry';

interface UseOrderInlineMutationOptions {
  batchLoading: boolean;
  isLoadingList: boolean;
  onApplyLocalUpdate: (
    orderId: string,
    newStatus?: OrderStatus,
    newPaymentStatus?: PaymentStatus,
    newItems?: Order['items'],
    newTotal?: number,
    newRevision?: string | number
  ) => void;
  onForceReload: () => Promise<void> | void;
  onOrdersChange: () => void;
}

const DEBOUNCE_ORDERS_CHANGE_MS = 1000;

export function useOrderInlineMutation({
  batchLoading,
  isLoadingList,
  onApplyLocalUpdate,
  onForceReload,
  onOrdersChange,
}: UseOrderInlineMutationOptions) {
  const { toast } = useToast();
  const [updatingFields, setUpdatingFields] = useState<Map<string, InlineUpdatingField>>(() => new Map());
  const updatingFieldsRef = useRef<Map<string, InlineUpdatingField>>(new Map());
  const [unresolvedTick, setUnresolvedTick] = useState(0);
  const [notices, setNotices] = useState<InlineBannerNotice[]>([]);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const { requestChange, confirmation } = useOrderChangeConfirmation('此訂單');

  const latestRef = useRef({
    batchLoading,
    isLoadingList,
    onApplyLocalUpdate,
    onForceReload,
    onOrdersChange,
    toast,
  });
  latestRef.current = {
    batchLoading,
    isLoadingList,
    onApplyLocalUpdate,
    onForceReload,
    onOrdersChange,
    toast,
  };

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleOrdersChange = useCallback(() => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      latestRef.current.onOrdersChange();
    }, DEBOUNCE_ORDERS_CHANGE_MS);
  }, []);

  // 卸載時若有待送防抖通知，立即 flush 一次避免統計過期
  useEffect(() => () => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
      latestRef.current.onOrdersChange();
    }
  }, []);

  const pushNotice = useCallback((notice: Omit<InlineBannerNotice, 'id'>) => {
    const id = `${notice.orderId}-${notice.kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setNotices((prev) => {
      const filtered = prev.filter(
        (item) => !(item.orderId === notice.orderId && item.kind === notice.kind && item.message === notice.message)
      );
      return [...filtered, { ...notice, id }];
    });
  }, []);

  const dismissNotice = useCallback((id: string) => {
    setNotices((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const clearAllNotices = useCallback(() => setNotices([]), []);
  const clearStaleNotices = useCallback(() => {
    setNotices((prev) => prev.filter((n) => n.kind !== 'stale'));
  }, []);

  const lockOrder = useCallback((orderId: string, field: InlineUpdatingField): boolean => {
    if (latestRef.current.batchLoading || updatingFieldsRef.current.has(orderId)) return false;
    updatingFieldsRef.current.set(orderId, field);
    setUpdatingFields(new Map(updatingFieldsRef.current));
    return true;
  }, []);

  const unlockOrder = useCallback((orderId: string) => {
    updatingFieldsRef.current.delete(orderId);
    setUpdatingFields(new Map(updatingFieldsRef.current));
  }, []);

  const classifyError = useCallback(
    (order: Order, error: unknown, fallbackLabel: string) => {
      const message = error instanceof Error ? error.message : fallbackLabel;
      if (hasPendingOperation(order.id)) {
        setUnresolvedTick((t) => t + 1);
        setLiveAnnouncement(`訂單 ${order.orderNumber} 更新結果待確認`);
        latestRef.current.toast({
          title: '更新結果待確認',
          description: `#${order.orderNumber} ${message}`,
          variant: 'destructive',
        });
        return;
      }
      setUnresolvedTick((t) => t + 1);
      if (error instanceof OrderMutationError && error.code === 'STALE_ORDER') {
        setLiveAnnouncement(`訂單 ${order.orderNumber} 版本已變更，請重新載入`);
        pushNotice({
          orderId: order.id,
          orderNumber: order.orderNumber,
          kind: 'stale',
          message: '訂單資料已被其他人更新，請重新載入後再操作。',
        });
        latestRef.current.toast({
          title: '資料版本已變更',
          description: `#${order.orderNumber} 已被更新，請點擊上方「重新載入」。`,
          variant: 'destructive',
        });
        return;
      }
      setLiveAnnouncement(`訂單 ${order.orderNumber} ${fallbackLabel}`);
      latestRef.current.toast({
        title: fallbackLabel,
        description: `#${order.orderNumber} ${message}`,
        variant: 'destructive',
      });
    },
    [pushNotice]
  );

  const executeStatusUpdate = useCallback(
    async (order: Order, nextStatus: OrderStatus) => {
      if (order.status === nextStatus || hasPendingOperation(order.id)) return;
      if (!lockOrder(order.id, 'status')) return;
      setLiveAnnouncement(`訂單 ${order.orderNumber} 狀態更新中`);
      try {
        const receipt = await updateOrderStatus(order.id, nextStatus, order.revision);
        if (receipt.warning) {
          pushNotice({
            orderId: order.id,
            orderNumber: order.orderNumber,
            kind: 'warning',
            message: receipt.warning,
          });
        }
        setLiveAnnouncement(`訂單 ${order.orderNumber} 狀態已更新為 ${nextStatus}`);
        latestRef.current.toast({
          title: '狀態已更新',
          description: receipt.warning || `#${order.orderNumber} → ${nextStatus}`,
        });
        if (latestRef.current.isLoadingList) {
          void latestRef.current.onForceReload();
        } else {
          latestRef.current.onApplyLocalUpdate(order.id, nextStatus, undefined, undefined, undefined, receipt.revision);
        }
        scheduleOrdersChange();
      } catch (error) {
        classifyError(order, error, '更新訂單狀態失敗');
      } finally {
        unlockOrder(order.id);
      }
    },
    [classifyError, lockOrder, pushNotice, scheduleOrdersChange, unlockOrder]
  );

  const requestStatusUpdate = useCallback(
    (order: Order, nextStatus: OrderStatus, onCancelConfirm?: () => void) => {
      if (order.status === nextStatus || latestRef.current.batchLoading) return;
      if (updatingFieldsRef.current.has(order.id) || hasPendingOperation(order.id)) return;
      requestChange(
        nextStatus,
        () => { void executeStatusUpdate(order, nextStatus); },
        `訂單 ${order.orderNumber}`,
        onCancelConfirm
      );
    },
    [executeStatusUpdate, requestChange]
  );

  const requestPaymentUpdate = useCallback(
    async (order: Order, nextPayment: Exclude<PaymentStatus, ''>) => {
      if (order.paymentStatus === nextPayment || hasPendingOperation(order.id)) return;
      if (!lockOrder(order.id, 'payment')) return;
      setLiveAnnouncement(`訂單 ${order.orderNumber} 款項更新中`);
      try {
        const receipt = await updateOrderPaymentStatus(order.id, nextPayment, order.revision);
        if (receipt.warning) {
          pushNotice({
            orderId: order.id,
            orderNumber: order.orderNumber,
            kind: 'warning',
            message: receipt.warning,
          });
        }
        setLiveAnnouncement(`訂單 ${order.orderNumber} 款項已更新為 ${nextPayment}`);
        latestRef.current.toast({
          title: '款項已更新',
          description: `#${order.orderNumber} → ${nextPayment}`,
        });
        if (latestRef.current.isLoadingList) {
          void latestRef.current.onForceReload();
        } else {
          latestRef.current.onApplyLocalUpdate(order.id, undefined, nextPayment, undefined, undefined, receipt.revision);
        }
        scheduleOrdersChange();
      } catch (error) {
        classifyError(order, error, '更新款項狀態失敗');
      } finally {
        unlockOrder(order.id);
      }
    },
    [classifyError, lockOrder, pushNotice, scheduleOrdersChange, unlockOrder]
  );

  const retryUnresolved = useCallback(
    async (order: Order) => {
      if (!lockOrder(order.id, 'retry')) return;
      setLiveAnnouncement(`訂單 ${order.orderNumber} 重新確認結果中`);
      try {
        const receipt = await retryPendingInlineOperation(order.id, order.revision);
        clearOrderCache();
        setUnresolvedTick((t) => t + 1);
        if (receipt.warning) {
          pushNotice({
            orderId: order.id,
            orderNumber: order.orderNumber,
            kind: 'warning',
            message: receipt.warning,
          });
        }
        setLiveAnnouncement(`訂單 ${order.orderNumber} 已重新確認結果，正在重載清單`);
        latestRef.current.toast({
          title: '已重新確認更新結果',
          description: `#${order.orderNumber} 已與伺服器同步，正在重新載入清單。`,
        });
        void latestRef.current.onForceReload();
        scheduleOrdersChange();
      } catch (error) {
        classifyError(order, error, '重新確認結果失敗');
      } finally {
        unlockOrder(order.id);
      }
    },
    [classifyError, lockOrder, pushNotice, scheduleOrdersChange, unlockOrder]
  );

  const getUnresolvedState = useCallback(
    (orderId: string): UnresolvedInlineState => {
      void unresolvedTick;
      // 正常寫入進行中（非重試）不得誤判為結果待確認
      const inFlight = updatingFieldsRef.current.get(orderId);
      if (inFlight && inFlight !== 'retry') {
        return { unresolved: false, canRetry: false };
      }
      if (!hasPendingOperation(orderId)) {
        return { unresolved: false, canRetry: false };
      }
      const pending = getPendingOperation(orderId);
      const canRetry = Boolean(
        pending &&
          (pending.kind === 'status' || pending.kind === 'payment') &&
          typeof pending.targetValue === 'string'
      );
      return {
        unresolved: true,
        canRetry,
        kind: pending?.kind,
        targetValue: pending?.targetValue,
      };
    },
    [unresolvedTick]
  );

  const isOrderUpdating = useCallback((orderId: string) => updatingFieldsRef.current.has(orderId), []);

  return {
    updatingFields,
    hasUpdating: updatingFields.size > 0,
    unresolvedTick,
    liveAnnouncement,
    notices,
    confirmation,
    dismissNotice,
    clearAllNotices,
    clearStaleNotices,
    getUnresolvedState,
    isOrderUpdating,
    requestStatusUpdate,
    requestPaymentUpdate,
    retryUnresolved,
  };
}
