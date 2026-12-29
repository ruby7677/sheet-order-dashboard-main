import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { ChevronUp } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ScrollToTopButtonProps {
  /** 顯示按鈕的滾動百分比閾值，預設為 40% */
  threshold?: number;
  /** 自定義樣式類名 */
  className?: string;
}

const ScrollToTopButton: React.FC<ScrollToTopButtonProps> = ({ 
  threshold = 40,
  className 
}) => {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const toggleVisibility = () => {
      // 計算滾動百分比（避免無捲動高度時產生 NaN）
      const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
      const documentHeight = document.documentElement.scrollHeight - document.documentElement.clientHeight;
      if (documentHeight <= 0) {
        setIsVisible(false);
        return;
      }
      const scrollPercentage = (scrollTop / documentHeight) * 100;

      // 當滾動超過閾值時顯示按鈕
      setIsVisible(scrollPercentage > threshold);
    };

    // 添加滾動事件監聽器
    window.addEventListener('scroll', toggleVisibility, { passive: true });

    // 初始檢查
    toggleVisibility();

    // 清理事件監聽器
    return () => {
      window.removeEventListener('scroll', toggleVisibility);
    };
  }, [threshold]);

  const scrollToTop = () => {
    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  };

  if (!isVisible) {
    return null;
  }

  return (
    <Button
      onClick={scrollToTop}
      size="icon"
      className={cn(
        "fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-4 z-30 h-11 w-11 rounded-full shadow-lg md:bottom-4 md:right-2.5 md:h-10 md:w-10 xl:right-5",
        "bg-primary/90 hover:bg-primary text-primary-foreground",
        "transition-all duration-200 ease-out",
        "hover:shadow-xl active:scale-95",
        "border-2 border-white/20",
        "backdrop-blur-sm",
        className
      )}
      aria-label="回到頂端"
    >
      <ChevronUp className="h-5 w-5" />
    </Button>
  );
};

export default ScrollToTopButton;
