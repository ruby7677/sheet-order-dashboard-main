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
  LogOut
} from 'lucide-react';
import { cn } from '@/lib/utils';
import useScrollAwareMenu from '@/hooks/useScrollAwareMenu';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';

export type PageMode = 'orders' | 'customers' | 'products' | 'delivery-settings' | 'operations' | 'manual';

interface ModernSidebarProps {
  pageMode: PageMode;
  onPageModeChange: (mode: PageMode) => void;
  orderStats?: {
    total: number;
    pending: number;
    completed: number;
  };
  customerStats?: {
    total: number;
    active: number;
  };
  className?: string;
}

interface MenuItem {
  id: PageMode;
  label: string;
  icon: typeof ShoppingBag;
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
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {/* 標題區域 */}
      <div className="shrink-0 p-4 border-b border-border/50">
        <div className="flex min-w-0 items-center justify-between gap-2">
          {showFullContent && (
            <div className="min-w-0 flex-1">
              <h2 className="whitespace-normal break-words text-lg font-bold text-foreground">蘿蔔糕訂單系統</h2>
              <p className="text-xs text-muted-foreground">管理後台</p>
            </div>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={onToggleCollapsed}
            className="h-8 w-8 shrink-0 hidden lg:flex"
            aria-label={isCollapsed ? '展開側邊欄' : '收合側邊欄'}
          >
            {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </Button>
        </div>
      </div>

      {/* 導航選單 */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 space-y-2">
        {menuItems.map((item) => {
          const Icon = item.icon;
          const isActive = pageMode === item.id;
          const hasBadge = typeof item.badge === 'number' && item.badge > 0;
          const badgeText = hasBadge ? `${item.badgeLabel} ${item.badge}` : '';
          const compactName = hasBadge ? `${item.label}，${badgeText}` : item.label;

          return (
            <Button
              key={item.id}
              variant={isActive ? "default" : "ghost"}
              aria-label={isCompact ? compactName : undefined}
              aria-current={isActive ? 'page' : undefined}
              title={isCompact ? compactName : undefined}
              className={cn(
                "w-full min-w-0 whitespace-normal justify-start h-auto p-3 transition-all duration-200",
                isActive 
                  ? "bg-primary text-primary-foreground shadow-md" 
                  : "hover:bg-accent hover:text-accent-foreground",
                isCompact && "justify-center px-2"
              )}
              onClick={() => {
                item.onClick();
                onItemSelected();
              }}
            >
              <div className="flex w-full min-w-0 items-start gap-3">
                <span className="relative flex-shrink-0">
                  <Icon className={cn("h-5 w-5", isActive && "text-primary-foreground")} />
                  {isCompact && hasBadge && (
                    <Badge
                      variant={isActive ? "secondary" : "default"}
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
                            variant={isActive ? "secondary" : "default"}
                            className="h-5 min-w-5 shrink-0 px-1.5 text-xs tabular-nums"
                            aria-label={`${item.badgeLabel} ${item.badge}`}
                          >
                            {item.badge}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <p className="mt-1 whitespace-normal break-words text-xs opacity-70">{item.description}</p>
                  </div>
                )}
              </div>
            </Button>
          );
        })}

      </div>

      <div className="shrink-0 p-3 border-t border-border/50">
        {showFullContent && <p className="text-xs text-muted-foreground truncate mb-2" title={userEmail}>{userEmail}</p>}
        <Button type="button" variant="outline" className="w-full" onClick={onLogout} aria-label="登出管理後台" title="登出管理後台">
          <LogOut className="h-4 w-4" />
          {showFullContent && <span className="ml-2">登出</span>}
        </Button>
      </div>

    </div>
  );
};

const SIDEBAR_COLLAPSED_KEY = 'admin-sidebar-collapsed';

const ModernSidebar: React.FC<ModernSidebarProps> = ({
  pageMode,
  onPageModeChange,
  orderStats,
  customerStats,
  className
}) => {
  const { user, logout } = useAuth();
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [isContentScrolled, setIsContentScrolled] = useState(false);
  
  // 滾動感知邏輯
  const scrollState = useScrollAwareMenu({
    hideThreshold: 80,
    showThreshold: 40,
    hideDelay: 200,
    hideAtTop: false, // 在頂部也顯示按鈕
    minScrollDistance: 5
  });

  // 記住側邊欄收合狀態
  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(isCollapsed));
    } catch {
      // 儲存失敗時忽略（例如隱私模式）
    }
  }, [isCollapsed]);

  // 監聽主內容區域的滾動狀態
  useEffect(() => {
    const handleScroll = () => {
      const scrolled = window.scrollY > 20;
      setIsContentScrolled(scrolled);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll(); // 初始檢查
    
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const menuItems: MenuItem[] = [
    {
      id: 'orders' as const,
      label: '訂單管理',
      icon: ShoppingBag,
      badge: orderStats?.total,
      badgeLabel: '訂單總數',
      description: '管理所有訂單',
      onClick: () => onPageModeChange('orders')
    },
    {
      id: 'customers' as const,
      label: '客戶資料',
      icon: Users,
      badge: customerStats?.total || 0,
      badgeLabel: '客戶總數',
      description: '管理客戶資訊',
      onClick: () => onPageModeChange('customers')
    },
    {id:'operations' as const,label:'待辦對帳',icon:ClipboardCheck,description:'待確認操作與紀錄',onClick:()=>onPageModeChange('operations')},
    {id:'products' as const,label:'商品設定',icon:Package,description:'商品資料與庫存',onClick:()=>onPageModeChange('products')},
    {id:'delivery-settings' as const,label:'到貨日期設定',icon:Calendar,description:'前台可選到貨日期',onClick:()=>onPageModeChange('delivery-settings')},
    {id:'manual' as const,label:'手抄單',icon:PenLine,description:'管理員代客建立訂單',onClick:()=>onPageModeChange('manual')},
  ];

  return (
    <>
      {/* 手機版選單按鈕 - 智能顯示/隱藏 */}
      <Button
        variant={isContentScrolled ? "default" : "ghost"}
        size="icon"
        className={cn(
          "lg:hidden fixed transition-all duration-300 ease-in-out z-40",
          "w-12 h-12 rounded-full shadow-lg backdrop-blur-sm",
          // 動態位置：根據滾動狀態調整
          scrollState.isVisible 
            ? "top-4 left-4 translate-y-0 opacity-100" 
            : "-top-16 left-4 -translate-y-2 opacity-0",
          // 背景樣式：根據內容滾動狀態調整
          isContentScrolled 
            ? "bg-primary/90 hover:bg-primary border border-primary/20" 
            : "bg-background/80 hover:bg-accent border border-border/50",
          // 確保不會遮擋內容
          "hover:scale-105 active:scale-95"
        )}
        onClick={() => setIsMobileOpen(true)}
        aria-label="開啟選單"
        aria-expanded={isMobileOpen}
        aria-haspopup="dialog"
        tabIndex={scrollState.isVisible ? undefined : -1}
        aria-hidden={scrollState.isVisible ? undefined : true}
        style={{
          // 使用 transform 而非 top 來優化性能
          transform: scrollState.isVisible 
            ? 'translateY(0) scale(1)' 
            : 'translateY(-100%) scale(0.9)'
        }}
      >
        <Menu className={cn(
          "h-5 w-5 transition-colors duration-200",
          isContentScrolled ? "text-primary-foreground" : "text-foreground"
        )} />
      </Button>

      {/* 桌面版側邊欄 */}
      <div className={cn(
        "hidden lg:sticky lg:top-0 lg:h-[100dvh] lg:flex flex-col bg-card border-r border-border/50 transition-all duration-300",
        isCollapsed ? "w-16" : "w-64",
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

      {/* 手機版側邊欄：使用 Sheet 以獲得焦點鎖定與 ESC 關閉 */}
      <Sheet open={isMobileOpen} onOpenChange={setIsMobileOpen}>
        <SheetContent side="left" className="flex min-h-0 w-64 flex-col bg-card border-r border-border/50 p-0" id="mobile-sidebar">
          <div className="shrink-0 flex min-w-0 items-center justify-between gap-2 p-4 border-b border-border/50">
            <SheetTitle className="min-w-0 flex-1 whitespace-normal break-words text-lg font-bold">選單</SheetTitle>
            <SheetDescription className="sr-only">選擇管理頁面或登出</SheetDescription>
          </div>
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
