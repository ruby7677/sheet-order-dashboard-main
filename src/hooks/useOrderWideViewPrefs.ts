import { useCallback, useState } from 'react';
import {
  DEFAULT_HIDDEN_COLUMNS,
  WIDE_OPTIONAL_COLUMN_KEYS,
  type OrderViewMode,
  type WideDensity,
  type WideOptionalColumnKey,
  type WidePageSize,
} from '@/utils/orderWideTable';

export const ORDER_WIDE_PREFS_STORAGE_KEY = 'lopokao_order_wide_prefs_v1';

export interface OrderWideViewPrefs {
  version: 1;
  viewMode: OrderViewMode;
  hiddenColumns: WideOptionalColumnKey[];
  density: WideDensity;
  pageSize: WidePageSize;
}

const VALID_VIEW_MODES = new Set<string>(['standard', 'wide']);
const VALID_DENSITIES = new Set<string>(['compact', 'comfortable']);
const VALID_PAGE_SIZES = new Set<unknown>([20, 50, 'all']);
const VALID_OPTIONAL_COLUMN_SET = new Set<string>(WIDE_OPTIONAL_COLUMN_KEYS);

export const DEFAULT_WIDE_VIEW_PREFS: OrderWideViewPrefs = {
  version: 1,
  viewMode: 'standard',
  hiddenColumns: [...DEFAULT_HIDDEN_COLUMNS],
  density: 'compact',
  pageSize: 50,
};

function sanitizePrefs(raw: unknown): OrderWideViewPrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_WIDE_VIEW_PREFS, hiddenColumns: [...DEFAULT_HIDDEN_COLUMNS] };
  }
  const obj = raw as Record<string, unknown>;
  const viewMode: OrderViewMode =
    typeof obj.viewMode === 'string' && VALID_VIEW_MODES.has(obj.viewMode)
      ? (obj.viewMode as OrderViewMode)
      : DEFAULT_WIDE_VIEW_PREFS.viewMode;

  const density: WideDensity =
    typeof obj.density === 'string' && VALID_DENSITIES.has(obj.density)
      ? (obj.density as WideDensity)
      : DEFAULT_WIDE_VIEW_PREFS.density;

  const pageSize: WidePageSize = VALID_PAGE_SIZES.has(obj.pageSize)
    ? (obj.pageSize as WidePageSize)
    : DEFAULT_WIDE_VIEW_PREFS.pageSize;

  let hiddenColumns: WideOptionalColumnKey[];
  if (Array.isArray(obj.hiddenColumns)) {
    const dedup = new Set<WideOptionalColumnKey>();
    for (const item of obj.hiddenColumns) {
      if (typeof item === 'string' && VALID_OPTIONAL_COLUMN_SET.has(item)) {
        dedup.add(item as WideOptionalColumnKey);
      }
    }
    hiddenColumns = Array.from(dedup);
  } else {
    hiddenColumns = [...DEFAULT_HIDDEN_COLUMNS];
  }

  return {
    version: 1,
    viewMode,
    hiddenColumns,
    density,
    pageSize,
  };
}

function readStoredPrefs(): OrderWideViewPrefs {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_WIDE_VIEW_PREFS, hiddenColumns: [...DEFAULT_HIDDEN_COLUMNS] };
    }
    const raw = window.localStorage.getItem(ORDER_WIDE_PREFS_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_WIDE_VIEW_PREFS, hiddenColumns: [...DEFAULT_HIDDEN_COLUMNS] };
    }
    return sanitizePrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_WIDE_VIEW_PREFS, hiddenColumns: [...DEFAULT_HIDDEN_COLUMNS] };
  }
}

function writeStoredPrefs(prefs: OrderWideViewPrefs): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(ORDER_WIDE_PREFS_STORAGE_KEY, JSON.stringify(prefs));
    }
  } catch {
    // 無痕模式或配額受限時略過持久化，不中斷介面操作
  }
}

export function useOrderWideViewPrefs() {
  const [prefs, setPrefs] = useState<OrderWideViewPrefs>(readStoredPrefs);

  const updatePrefs = useCallback((updater: (prev: OrderWideViewPrefs) => OrderWideViewPrefs) => {
    setPrefs((prev) => {
      const next = sanitizePrefs(updater(prev));
      writeStoredPrefs(next);
      return next;
    });
  }, []);

  const setViewMode = useCallback(
    (viewMode: OrderViewMode) => updatePrefs((prev) => ({ ...prev, viewMode })),
    [updatePrefs]
  );

  const setDensity = useCallback(
    (density: WideDensity) => updatePrefs((prev) => ({ ...prev, density })),
    [updatePrefs]
  );

  const setPageSize = useCallback(
    (pageSize: WidePageSize) => updatePrefs((prev) => ({ ...prev, pageSize })),
    [updatePrefs]
  );

  const toggleColumn = useCallback(
    (key: WideOptionalColumnKey) =>
      updatePrefs((prev) => {
        const exists = prev.hiddenColumns.includes(key);
        const hiddenColumns = exists
          ? prev.hiddenColumns.filter((col) => col !== key)
          : [...prev.hiddenColumns, key];
        return { ...prev, hiddenColumns };
      }),
    [updatePrefs]
  );

  const resetColumns = useCallback(
    () => updatePrefs((prev) => ({ ...prev, hiddenColumns: [...DEFAULT_HIDDEN_COLUMNS] })),
    [updatePrefs]
  );

  return {
    prefs,
    setViewMode,
    setDensity,
    setPageSize,
    toggleColumn,
    resetColumns,
  };
}
