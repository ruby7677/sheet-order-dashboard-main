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
  MoreHorizontal,
  Menu,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export const PAGE_TITLES: Record<PageMode, string> = {
  orders: '訂單管理',
  customers: '客戶資料',
  operations: '待辦對帳',
  products: '商品設定',
  'delivery-settings': '到貨日期設定',
  stores: '7-11 門市',
  manual: '手抄單',
};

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

const SECONDARY_MODES = new Set<PageMode>(['customers', 'delivery-settings', 'stores']);

interface AdminPageShellProps {
  pageMode: PageMode;
  onPageModeChange: (mode: PageMode) => void;
  orderStats?: { total: number };
  customerStats?: { total: number };
  /** 行動／平板頂部列顯示的當前項目筆數 */
  headerBadgeCount?: number;
  /** 行動／平板頂部列右側精簡動作區 */
  mobileHeaderActions?: React.ReactNode;
  /** 批次選取等底部操作列開啟時暫時隱藏底部導覽，避免重疊 */
  hideBottomNav?: boolean;
  children: React.ReactNode;
}

const AdminPageShell: React.FC<AdminPageShellProps> = ({
  pageMode,
  onPageModeChange,
  orderStats,
  customerStats,
  headerBadgeCount,
  mobileHeaderActions,
  hideBottomNav = false,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const pageTitle = PAGE_TITLES[pageMode];
  const isMoreActive = SECONDARY_MODES.has(pageMode);

  return (
    <div className="min-h-dvh bg-background flex">
      <ModernSidebar
        pageMode={pageMode}
        onPageModeChange={onPageModeChange}
        orderStats={orderStats}
        customerStats={customerStats}
        mobileOpen={mobileMenuOpen}
        onMobileOpenChange={setMobileMenuOpen}
        hideMobileTrigger
      />

      <div className="flex-1 min-w-0 flex flex-col min-h-dvh">
        {/* <1024px 固定 56px Top App Bar：消除浮動漢堡鈕遮擋標題與下捲失聯 */}
        <header
          className="lg:hidden sticky top-0 z-30 border-b border-border/80 bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm"
        >
          <div className="flex h-14 items-center justify-between gap-2 px-2 sm:px-4">
            <div className="flex min-w-0 items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-11 w-11 shrink-0"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="開啟選單"
                aria-expanded={mobileMenuOpen}
                aria-haspopup="dialog"
              >
                <Menu className="h-5 w-5" />
              </Button>
              <span className="truncate text-base font-semibold text-foreground">
                {pageTitle}
              </span>
              {typeof headerBadgeCount === 'number' && (
                <Badge variant="secondary" className="h-5 shrink-0 px-1.5 text-xs tabular-nums">
                  {headerBadgeCount}
                </Badge>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {mobileHeaderActions}
              <ThemeToggle compact />
            </div>
          </div>
        </header>

        <main className="flex-1 min-w-0 px-3 py-3 pb-[calc(5.25rem+env(safe-area-inset-bottom))] sm:px-5 sm:py-5 md:pb-6">
          {children}
        </main>
      </div>

      {/* <768px 固定底部 5 格拇指導覽列：訂單／手抄單／商品／對帳／更多 */}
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
                    isActive
                      ? 'text-primary'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <span
                    className={cn(
                      'flex h-7 w-11 items-center justify-center rounded-full transition-colors',
                      isActive && 'bg-primary/12'
                    )}
                  >
                    <Icon className="h-5 w-5" />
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
                isMoreActive
                  ? 'text-primary'
                  : 'text-muted-foreground hover:text-foreground'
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
