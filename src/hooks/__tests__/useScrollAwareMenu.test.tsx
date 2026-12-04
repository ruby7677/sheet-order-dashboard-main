import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import useScrollAwareMenu from '../useScrollAwareMenu';

const setScrollY = (value: number) => {
  Object.defineProperty(window, 'scrollY', { value, configurable: true, writable: true });
};

const countScrollListeners = (spy: ReturnType<typeof vi.spyOn>) =>
  spy.mock.calls.filter(([type]) => type === 'scroll').length;

describe('useScrollAwareMenu', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0) as unknown as number);
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
    setScrollY(0);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setScrollY(0);
  });

  it('registers the scroll listener only once across scroll updates and re-renders', () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const { result, rerender, unmount } = renderHook(() => useScrollAwareMenu({ hideAtTop: false }));
    expect(countScrollListeners(addSpy)).toBe(1);

    for (const y of [30, 80, 200]) {
      act(() => {
        setScrollY(y);
        window.dispatchEvent(new Event('scroll'));
        vi.advanceTimersByTime(1);
      });
    }
    rerender();
    act(() => { vi.advanceTimersByTime(500); });

    expect(result.current.scrollY).toBe(200);
    expect(result.current.isScrolling).toBe(false);
    expect(countScrollListeners(addSpy)).toBe(1);

    unmount();
    expect(countScrollListeners(removeSpy)).toBe(1);
  });

  it('exposes isScrolledPastTop with a threshold of 20px', () => {
    const { result } = renderHook(() => useScrollAwareMenu({ hideAtTop: false, minScrollDistance: 5 }));
    expect(result.current.isScrolledPastTop).toBe(false);

    act(() => {
      setScrollY(21);
      window.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(1);
    });
    expect(result.current.isScrolledPastTop).toBe(true);

    act(() => {
      setScrollY(20);
      window.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(1);
    });
    expect(result.current.isScrolledPastTop).toBe(false);
  });
});
