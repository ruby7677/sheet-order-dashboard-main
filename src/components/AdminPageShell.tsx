import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import ModernSidebar, { type PageMode } from '@/components/ModernSidebar';
import ScrollToTopButton from '@/components/ScrollToTopButton';
import ThemeToggle from '@/components/ThemeToggle';
import {
  ShoppingBag,
  PenLine,
  Package,
  ClipboardCheck,
  Users,
  MoreHorizontal,
  Menu,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { PAGE_TITLES } from '@/lib/adminNav';

const BOTTOM_NAV_ITEMS: Array<{
  id: PageMode;
  label: string;
  icon: typeof ShoppingBag;
}> = [
  { id: 'orders', label: '訂單', icon: ShoppingBag },
  { id: 'manual', label: '手抄單', icon: PenLine },
  { id: 'products', label: '商品', icon: Package },
  { id: 'operations', label: '對帳', icon: ClipboardCheck },
];

const TABLET_RAIL_ITEMS: Array<{
  id: PageMode;
  label: string;
  icon: typeof ShoppingBag;
}> = [
  ...BOTTOM_NAV_ITEMS,
  { id: 'customers', label: '客戶', icon: Users },
];

const SECONDARY_MODES = new Set<PageMode>(['customers', 'delivery-settings', 'stores']);
const TABLET_MORE_MODES = new Set<PageMode>(['delivery-settings', 'stores']);

interface AdminPageShellProps {
  pageMode: PageMode;
  onPageModeChange: (mode: PageMode) => void;
  orderStats?: { total: number };
  pendingCount?: number;
  customerStats?: { total: number };
  headerBadgeCount?: number;
  mobileHeaderActions?: React.ReactNode;
  hideBottomNav?: boolean;
  children: React.ReactNode;
}

const AdminPageShell: React.FC<AdminPageShellProps> = ({
  pageMode,
  onPageModeChange,
  orderStats,
  pendingCount,
  customerStats,
  headerBadgeCount,
  mobileHeaderActions,
  hideBottomNav = false,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const pendingBadge = pendingCount !== undefined && pendingCount > 0 && (
    <span aria-label={'待辦筆數 ' + pendingCount}
      className="absolute -top-1.5 left-3 min-w-4 rounded-full bg-red-700 px-1 text-center text-[10px] leading-4 text-white tabular-nums dark:bg-red-300 dark:text-red-950">
      {pendingCount > 99 ? '99+' : pendingCount}
    </span>
  );
  const pageTitle = PAGE_TITLES[pageMode];
  const isMoreActive = SECONDARY_MODES.has(pageMode);
  const isTabletMoreActive = TABLET_MORE_MODES.has(pageMode);

  return (
    <div className="min-h-dvh bg-background flex">
      {/* 無障礙 Skip Link：鍵盤使用者可一鍵跳過導覽列直達主內容 */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[120] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-lg"
      >
        跳至主內容
      </a>

      {/* 桌面版側邊欄 (>=1024px) 與行動／平板抽屜 */}
      <ModernSidebar
        pageMode={pageMode}
        onPageModeChange={onPageModeChange}
        orderStats={orderStats}
        pendingCount={pendingCount}
        customerStats={customerStats}
        mobileOpen={mobileMenuOpen}
        onMobileOpenChange={setMobileMenuOpen}
        hideMobileTrigger
      />

      {/* 平板專屬左側 Navigation Rail (768–1023px)：消除沒有底部導覽也無側欄的兩頭空 */}
      <aside
        aria-label="平板快速導覽"
        className="hidden md:sticky md:top-0 md:flex md:h-dvh md:w-[72px] md:shrink-0 md:flex-col md:items-center md:justify-between md:border-r md:border-border/60 md:bg-card md:py-3 lg:hidden"
      >
        <div className="flex w-full flex-col items-center gap-1 px-1.5">
          {TABLET_RAIL_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = pageMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onPageModeChange(item.id)}
                className={cn(
                  'flex min-h-12 w-full flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-medium transition-colors',
                  isActive
                    ? 'bg-primary/12 text-primary'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                )}
              >
                <span className="relative">
                  <Icon className="h-5 w-5" />
                  {item.id === 'operations' && pendingBadge}
                </span>
                <span className="leading-none">{item.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="更多設定與帳號"
            aria-expanded={mobileMenuOpen}
            aria-haspopup="dialog"
            className={cn(
              'flex min-h-12 w-full flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-medium transition-colors',
              isTabletMoreActive
                ? 'bg-primary/12 text-primary'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground'
            )}
          >
            <MoreHorizontal className="h-5 w-5" />
            <span className="leading-none">更多</span>
          </button>
        </div>

        <ThemeToggle compact />
      </aside>

      <div className="flex-1 min-w-0 flex flex-col min-h-dvh">
        {/* <1024px 固定 56px Top App Bar */}
        <header className="lg:hidden sticky top-0 z-30 border-b border-border/80 bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
          <div className="flex h-14 items-center justify-between gap-2 px-2 sm:px-4">
            <div className="flex min-w-0 items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-11 w-11 shrink-0 md:hidden"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="開啟選單"
                aria-expanded={mobileMenuOpen}
                aria-haspopup="dialog"
              >
                <Menu className="h-5 w-5" />
              </Button>
              <span className="truncate text-base font-semibold text-foreground">{pageTitle}</span>
              {typeof headerBadgeCount === 'number' && (
                <Badge variant="secondary" className="h-5 shrink-0 px-1.5 text-xs tabular-nums">
                  {headerBadgeCount}
                </Badge>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {mobileHeaderActions}
              <ThemeToggle compact className="md:hidden" />
            </div>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 min-w-0 px-3 py-3 pb-[calc(5.25rem+env(safe-area-inset-bottom))] focus:outline-hidden sm:px-5 sm:py-5 md:pb-6"
        >
          {children}
        </main>
      </div>

      {/* <768px 固定底部 5 格拇指導覽列 */}
      {!hideBottomNav && (
        <nav
          aria-label="底部快速導覽"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-2px_10px_rgba(0,0,0,0.05)] backdrop-blur-sm md:hidden"
        >
          <div className="grid h-14 grid-cols-5">
            {BOTTOM_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = pageMode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => onPageModeChange(item.id)}
                  className={cn(
                    'flex min-h-11 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors',
                    isActive ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <span
                    className={cn(
                      'flex h-7 w-11 items-center justify-center rounded-full transition-colors',
                      isActive && 'bg-primary/12'
                    )}
                  >
                    <span className="relative">
                      <Icon className="h-5 w-5" />
                      {item.id === 'operations' && pendingBadge}
                    </span>
                  </span>
                  <span className="leading-none">{item.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="更多功能選單"
              aria-expanded={mobileMenuOpen}
              aria-haspopup="dialog"
              className={cn(
                'flex min-h-11 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors',
                isMoreActive ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <span
                className={cn(
                  'flex h-7 w-11 items-center justify-center rounded-full transition-colors',
                  isMoreActive && 'bg-primary/12'
                )}
              >
                <MoreHorizontal className="h-5 w-5" />
              </span>
              <span className="leading-none">更多</span>
            </button>
          </div>
        </nav>
      )}

      <ScrollToTopButton threshold={40} />
    </div>
  );
};

export default AdminPageShell;
