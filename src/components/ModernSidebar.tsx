import { useAuth } from '@/components/AuthProvider';
import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  ShoppingBag,
  Users,
  Menu,
  ChevronLeft,
  ChevronRight,
  Package,
  Calendar,
  ClipboardCheck,
  PenLine,
  Store,
  LogOut
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import ThemeToggle from '@/components/ThemeToggle';

export type PageMode = 'orders' | 'customers' | 'products' | 'delivery-settings' | 'operations' | 'manual' | 'stores';

interface ModernSidebarProps {
  pageMode: PageMode;
  onPageModeChange: (mode: PageMode) => void;
  orderStats?: { total: number };
  pendingCount?: number;
  customerStats?: { total: number };
  className?: string;
  /** 受控行動抽屜開關（由 AdminPageShell 統一觸發時傳入） */
  mobileOpen?: boolean;
  onMobileOpenChange?: (open: boolean) => void;
  /** 由外部 Top Bar 提供開啟選單按鈕時隱藏內建按鈕 */
  hideMobileTrigger?: boolean;
}

type MenuGroup = 'daily' | 'settings';

interface MenuItem {
  id: PageMode;
  label: string;
  icon: typeof ShoppingBag;
  group: MenuGroup;
  badge?: number;
  badgeLabel?: string;
  description: string;
  onClick: () => void;
}

interface SidebarContentProps {
  menuItems: MenuItem[];
  pageMode: PageMode;
  showFullContent: boolean;
  isCompact: boolean;
  isCollapsed: boolean;
  onToggleCollapsed: () => void;
  userEmail?: string;
  onLogout: () => void;
  onItemSelected: () => void;
}

const SIDEBAR_TITLE = '蘿蔔糕訂單系統';
const SIDEBAR_SUBTITLE = '管理後台';

const MENU_GROUP_LABELS: Record<MenuGroup, string> = {
  daily: '日常作業',
  settings: '店務設定',
};

const formatCompactBadge = (count: number) => (count > 99 ? '99+' : String(count));

const SidebarContent: React.FC<SidebarContentProps> = ({
  menuItems,
  pageMode,
  showFullContent,
  isCompact,
  isCollapsed,
  onToggleCollapsed,
  userEmail,
  onLogout,
  onItemSelected
}) => {
  const dailyItems = menuItems.filter(item => item.group === 'daily');
  const settingsItems = menuItems.filter(item => item.group === 'settings');

  const renderMenuItem = (item: MenuItem) => {
    const Icon = item.icon;
    const isActive = pageMode === item.id;
    const hasBadge = typeof item.badge === 'number' && item.badge > 0;
    const badgeText = hasBadge ? `${item.badgeLabel} ${item.badge}` : '';
    const compactName = hasBadge ? `${item.label}，${badgeText}` : item.label;

    return (
      <Button
        key={item.id}
        variant={isActive ? 'default' : 'ghost'}
        aria-label={isCompact ? compactName : undefined}
        aria-current={isActive ? 'page' : undefined}
        title={isCompact ? compactName : undefined}
        className={cn(
          'w-full min-h-11 min-w-0 whitespace-normal justify-start h-auto px-3 py-2.5 transition-colors duration-150',
          isActive
            ? 'bg-primary text-primary-foreground shadow-sm'
            : 'hover:bg-accent hover:text-accent-foreground',
          isCompact && 'justify-center px-2'
        )}
        onClick={() => {
          item.onClick();
          onItemSelected();
        }}
      >
        <div className="flex w-full min-w-0 items-start gap-3">
          <span className="relative flex-shrink-0 mt-0.5">
            <Icon className={cn('h-5 w-5', isActive && 'text-primary-foreground')} />
            {isCompact && hasBadge && (
              <Badge
                variant={item.id === 'operations' ? 'danger' : isActive ? 'secondary' : 'default'}
                className="absolute -top-1.5 -right-2 h-4 min-w-4 justify-center rounded-full px-1 py-0 text-[10px] leading-none tabular-nums"
                aria-hidden="true"
              >
                {formatCompactBadge(item.badge as number)}
              </Badge>
            )}
          </span>

          {showFullContent && (
            <div className="min-w-0 flex-1 text-left">
              <div className="flex min-w-0 items-start justify-between gap-2">
                <span className="min-w-0 flex-1 whitespace-normal break-words font-medium">{item.label}</span>
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  {hasBadge && (
                    <Badge
                      variant={item.id === 'operations' ? 'danger' : isActive ? 'secondary' : 'default'}
                      className="h-5 min-w-5 shrink-0 px-1.5 text-xs tabular-nums"
                      aria-label={`${item.badgeLabel} ${item.badge}`}
                    >
                      {item.badge}
                    </Badge>
                  )}
                </div>
              </div>
              <p className="mt-0.5 whitespace-normal break-words text-xs opacity-70">{item.description}</p>
            </div>
          )}
        </div>
      </Button>
    );
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {/* 標題區域（右側預留給行動 Sheet 關閉按鈕避免重疊） */}
      <div className="shrink-0 p-4 pr-14 lg:pr-4 border-b border-border/50">
        <div className="flex min-w-0 items-center justify-between gap-2">
          {showFullContent && (
            <div className="min-w-0 flex-1">
              <h2 className="whitespace-normal break-words text-lg font-bold text-foreground">{SIDEBAR_TITLE}</h2>
              <p className="text-xs text-muted-foreground">{SIDEBAR_SUBTITLE}</p>
            </div>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={onToggleCollapsed}
            className="h-9 w-9 shrink-0 hidden lg:flex"
            aria-label={isCollapsed ? '展開側邊欄' : '收合側邊欄'}
          >
            {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </Button>
        </div>
      </div>

      {/* 導航選單：依日常作業與店務設定分組 */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 space-y-4">
        <div className="space-y-1.5">
          {showFullContent && (
            <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">
              {MENU_GROUP_LABELS.daily}
            </div>
          )}
          {dailyItems.map(renderMenuItem)}
        </div>

        <div className="space-y-1.5 border-t border-border/50 pt-3">
          {showFullContent && (
            <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">
              {MENU_GROUP_LABELS.settings}
            </div>
          )}
          {settingsItems.map(renderMenuItem)}
        </div>
      </div>

      <div className="shrink-0 space-y-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-border/50">
        {showFullContent && <p className="text-xs text-muted-foreground truncate" title={userEmail}>{userEmail}</p>}
        <div className={cn('flex gap-2', isCompact && 'flex-col items-center')}>
          <ThemeToggle compact={isCompact} className={cn(!isCompact && 'flex-1')} />
          <Button
            type="button"
            variant="outline"
            size={isCompact ? 'icon' : 'sm'}
            className={cn(isCompact ? 'h-9 w-9 shrink-0' : 'h-10 shrink-0 px-3')}
            onClick={onLogout}
            aria-label="登出管理後台"
            title="登出管理後台"
          >
            <LogOut className="h-4 w-4" />
            {showFullContent && <span className="ml-1.5">登出</span>}
          </Button>
        </div>
      </div>
    </div>
  );
};

const SIDEBAR_COLLAPSED_KEY = 'admin-sidebar-collapsed';

const ModernSidebar: React.FC<ModernSidebarProps> = ({
  pageMode,
  onPageModeChange,
  orderStats,
  pendingCount,
  customerStats,
  className,
  mobileOpen,
  onMobileOpenChange,
  hideMobileTrigger = false,
}) => {
  const { user, logout } = useAuth();
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [internalMobileOpen, setInternalMobileOpen] = useState(false);

  const isMobileOpen = mobileOpen ?? internalMobileOpen;
  const setIsMobileOpen = (open: boolean) => {
    if (onMobileOpenChange) {
      onMobileOpenChange(open);
    } else {
      setInternalMobileOpen(open);
    }
  };

  // 記住側邊欄收合狀態
  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(isCollapsed));
    } catch {
      // 儲存失敗時忽略（例如隱私模式）
    }
  }, [isCollapsed]);

  const menuItems: MenuItem[] = [
    {
      id: 'orders' as const,
      label: '訂單管理',
      icon: ShoppingBag,
      group: 'daily',
      badge: orderStats?.total,
      badgeLabel: '訂單總數',
      description: '接單、出貨與收款管理',
      onClick: () => onPageModeChange('orders')
    },
    {
      id: 'manual' as const,
      label: '手抄單',
      icon: PenLine,
      group: 'daily',
      description: '管理員代客建立訂單',
      onClick: () => onPageModeChange('manual')
    },
    {
      id: 'operations' as const,
      label: '待辦對帳',
      icon: ClipboardCheck,
      group: 'daily',
      badge: pendingCount,
      badgeLabel: '待辦筆數',
      description: '待確認操作與紀錄',
      onClick: () => onPageModeChange('operations')
    },
    {
      id: 'customers' as const,
      label: '客戶資料',
      icon: Users,
      group: 'daily',
      badge: customerStats?.total,
      badgeLabel: '客戶總數',
      description: '管理客戶與回購紀錄',
      onClick: () => onPageModeChange('customers')
    },
    {
      id: 'products' as const,
      label: '商品設定',
      icon: Package,
      group: 'settings',
      description: '商品資料與庫存狀態',
      onClick: () => onPageModeChange('products')
    },
    {
      id: 'delivery-settings' as const,
      label: '到貨日期設定',
      icon: Calendar,
      group: 'settings',
      description: '前台可選到貨日期',
      onClick: () => onPageModeChange('delivery-settings')
    },
    {
      id: 'stores' as const,
      label: '7-11 門市',
      icon: Store,
      group: 'settings',
      description: '門市同步與自動套用',
      onClick: () => onPageModeChange('stores')
    },
  ];

  return (
    <>
      {/* 獨立使用時的備援選單鈕（由 AdminPageShell 承載頂部列時隱藏） */}
      {!hideMobileTrigger && (
        <Button
          variant="outline"
          size="icon"
          className="lg:hidden fixed top-3 left-3 z-40 h-11 w-11 rounded-lg bg-background/95 shadow-sm backdrop-blur-sm"
          onClick={() => setIsMobileOpen(true)}
          aria-label="開啟選單"
          aria-expanded={isMobileOpen}
          aria-haspopup="dialog"
        >
          <Menu className="h-5 w-5 text-foreground" />
        </Button>
      )}

      {/* 桌面版側邊欄 */}
      <div className={cn(
        'hidden lg:sticky lg:top-0 lg:h-[100dvh] lg:flex flex-col bg-card border-r border-border/50 transition-all duration-200',
        isCollapsed ? 'w-16' : 'w-60',
        className
      )}>
        <nav aria-label="主選單" className="min-h-0 flex-1">
          <SidebarContent
            menuItems={menuItems}
            pageMode={pageMode}
            showFullContent={!isCollapsed}
            isCompact={isCollapsed}
            isCollapsed={isCollapsed}
            onToggleCollapsed={() => setIsCollapsed(!isCollapsed)}
            userEmail={user?.email}
            onLogout={logout}
            onItemSelected={() => setIsMobileOpen(false)}
          />
        </nav>
      </div>

      {/* 行動／平板側邊抽屜：單一標題（避免雙重 Header），保留焦點鎖定與 ESC 關閉 */}
      <Sheet open={isMobileOpen} onOpenChange={setIsMobileOpen}>
        <SheetContent
          side="left"
          className="flex min-h-0 w-[min(18rem,85vw)] flex-col bg-card border-r border-border/50 p-0"
          id="mobile-sidebar"
        >
          <SheetTitle className="sr-only">{SIDEBAR_TITLE}選單</SheetTitle>
          <SheetDescription className="sr-only">選擇管理頁面或登出</SheetDescription>
          <nav aria-label="主選單（行動版）" className="min-h-0 flex-1">
            <SidebarContent
              menuItems={menuItems}
              pageMode={pageMode}
              showFullContent
              isCompact={false}
              isCollapsed={isCollapsed}
              onToggleCollapsed={() => setIsCollapsed(!isCollapsed)}
              userEmail={user?.email}
              onLogout={logout}
              onItemSelected={() => setIsMobileOpen(false)}
            />
          </nav>
        </SheetContent>
      </Sheet>
    </>
  );
};

export default ModernSidebar;
