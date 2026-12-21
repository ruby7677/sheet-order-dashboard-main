import { renderHook, waitFor, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { usePendingCount } from '@/hooks/usePendingCount';

const load = vi.hoisted(() => vi.fn());
vi.mock('@/services/operationsPagination', () => ({ loadOperationsPage: load }));
afterEach(cleanup);

it('uses both totals, skips duplicate reads on the operations page and hides failed counts', async () => {
  load.mockResolvedValueOnce({ total: 51 }).mockResolvedValueOnce({ total: 4 });
  const { result, rerender } = renderHook(
    (active: boolean) => usePendingCount(active, 0), { initialProps: false }
  );
  await waitFor(() => expect(result.current.pendingCount).toBe(55));
  rerender(true);
  expect(load).toHaveBeenCalledTimes(2);
  load.mockResolvedValueOnce({ total: 9 }).mockRejectedValueOnce(new Error('offline'));
  rerender(false);
  await waitFor(() => expect(result.current.pendingCount).toBeUndefined());
});
