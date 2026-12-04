import { useState, useEffect, useRef } from 'react';

interface UseScrollAwareMenuOptions {
  /** 隱藏按鈕的滾動閾值（像素） */
  hideThreshold?: number;
  /** 顯示按鈕的滾動閾值（像素） */
  showThreshold?: number;
  /** 延遲隱藏時間（毫秒） */
  hideDelay?: number;
  /** 是否在頁面頂部時隱藏按鈕 */
  hideAtTop?: boolean;
  /** 最小滾動距離才觸發隱藏/顯示邏輯 */
  minScrollDistance?: number;
}

interface ScrollState {
  /** 是否應該顯示選單按鈕 */
  isVisible: boolean;
  /** 當前滾動位置 */
  scrollY: number;
  /** 滾動方向：'up' | 'down' | 'none' */
  scrollDirection: 'up' | 'down' | 'none';
  /** 是否在頁面頂部 */
  isAtTop: boolean;
  /** 是否正在滾動 */
  isScrolling: boolean;
  /** 是否已捲動超過頂部門檻（scrollY > 20） */
  isScrolledPastTop: boolean;
}

const SCROLLED_PAST_TOP_THRESHOLD = 20;

const useScrollAwareMenu = (options: UseScrollAwareMenuOptions = {}): ScrollState => {
  const {
    hideThreshold = 100,
    showThreshold = 50,
    hideDelay = 150,
    hideAtTop = true,
    minScrollDistance = 10
  } = options;

  const [scrollState, setScrollState] = useState<ScrollState>({
    isVisible: true,
    scrollY: 0,
    scrollDirection: 'none',
    isAtTop: true,
    isScrolling: false,
    isScrolledPastTop: false
  });

  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScrollYRef = useRef(0);

  // 值沒有變化時回傳原物件，避免不必要的重新渲染
  const applyState = (patch: Partial<ScrollState>) => {
    setScrollState(prev => {
      const changed = (Object.keys(patch) as (keyof ScrollState)[]).some(key => prev[key] !== patch[key]);
      return changed ? { ...prev, ...patch } : prev;
    });
  };

  useEffect(() => {
    // 初始化滾動位置
    const initialScrollY = window.scrollY;
    lastScrollYRef.current = initialScrollY;
    applyState({
      scrollY: initialScrollY,
      isAtTop: initialScrollY <= 10,
      isVisible: hideAtTop ? initialScrollY > 10 : true,
      isScrolledPastTop: initialScrollY > SCROLLED_PAST_TOP_THRESHOLD
    });

    const updateScrollState = () => {
      const currentScrollY = window.scrollY;
      const lastScrollY = lastScrollYRef.current;
      const scrollDelta = Math.abs(currentScrollY - lastScrollY);
      const isScrolledPastTop = currentScrollY > SCROLLED_PAST_TOP_THRESHOLD;

      // 如果滾動距離太小，不更新其他狀態（僅同步是否已捲離頂部）
      if (scrollDelta < minScrollDistance && currentScrollY !== 0) {
        applyState({ isScrolledPastTop });
        return;
      }

      const direction = currentScrollY > lastScrollY ? 'down' : currentScrollY < lastScrollY ? 'up' : 'none';
      const isAtTop = currentScrollY <= 10;

      let isVisible = true;

      // 決定按鈕可見性的邏輯
      if (hideAtTop && isAtTop) {
        // 在頁面頂部時隱藏按鈕
        isVisible = false;
      } else if (direction === 'down' && currentScrollY > hideThreshold) {
        // 向下滾動且超過隱藏閾值時隱藏
        isVisible = false;
      } else if (direction === 'up' && currentScrollY > showThreshold) {
        // 向上滾動且超過顯示閾值時顯示
        isVisible = true;
      } else if (currentScrollY <= showThreshold) {
        // 接近頂部時根據 hideAtTop 設定決定
        isVisible = !hideAtTop;
      }

      applyState({
        scrollY: currentScrollY,
        scrollDirection: direction,
        isAtTop,
        isVisible,
        isScrolling: true,
        isScrolledPastTop
      });

      lastScrollYRef.current = currentScrollY;

      // 清除之前的計時器，設置新的計時器來標記滾動結束
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
      }
      hideTimerRef.current = setTimeout(() => {
        applyState({ isScrolling: false });
      }, hideDelay);
    };

    // 使用 passive 事件監聽器與 requestAnimationFrame 節流優化性能
    let ticking = false;
    let rafId: number | null = null;

    const handleScroll = () => {
      if (!ticking) {
        ticking = true;
        rafId = requestAnimationFrame(() => {
          rafId = null;
          updateScrollState();
          ticking = false;
        });
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [hideThreshold, showThreshold, hideDelay, hideAtTop, minScrollDistance]);

  return scrollState;
};

export default useScrollAwareMenu;
