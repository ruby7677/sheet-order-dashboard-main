import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Filter,
  BarChart3,
  RefreshCw,
  RotateCcw,
  Eye,
  EyeOff,
} from 'lucide-react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';

interface CompactControlPanelProps {
  statsComponent: React.ReactNode;
  filtersComponent: React.ReactNode;
  actionButtons: React.ReactNode;
  totalItems: number;
  selectedCount: number;
  itemType: '訂單' | '客戶';
  defaultExpanded?: boolean;
  onRefresh?: () => void;
  onResetFilters?: () => void;
  /** 常駐快速列（例如手機現場副駕駛的搜尋欄與單行橫滑快篩膠囊） */
  quickBar?: React.ReactNode;
  /** 已啟用的進階篩選條件數量（顯示於篩選鈕上） */
  activeFilterCount?: number;
  /** 篩選收合時顯示的可單獨清除條件標籤 */
  activeFilterChips?: React.ReactNode;
  /** 手機端收合次要動作的「⋯ 更多」選單；提供時手機隱藏散開的 actionButtons */
  mobileMoreMenu?: React.ReactNode;
}

const CompactControlPanel: React.FC<CompactControlPanelProps> = ({
  statsComponent,
  filtersComponent,
  actionButtons,
  totalItems,
  selectedCount,
  itemType,
  defaultExpanded = false,
  onRefresh,
  onResetFilters,
  quickBar,
  activeFilterCount = 0,
  activeFilterChips,
  mobileMoreMenu,
}) => {
  const [isStatsExpanded, setIsStatsExpanded] = useState(defaultExpanded);
  const [isFiltersExpanded, setIsFiltersExpanded] = useState(false);
  const [filtersMounted, setFiltersMounted] = useState(false);

  const toggleFilters = (open: boolean) => {
    setIsFiltersExpanded(open);
    if (open) setFiltersMounted(true);
  };

  return (
    <div className="mx-auto mb-3 max-w-7xl space-y-2 sm:mb-4">
      <Card className="border border-border/60 shadow-sm">
        <CardContent className="space-y-2.5 p-2.5 sm:p-3">
          {/* 頂部常駐快速列（現場副駕駛搜尋與快篩膠囊） */}
          {quickBar}

          {/* 控制按鈕、結果計數與桌面操作鈕 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {onRefresh && (
                <Button type="button" variant="outline" size="icon" className="size-11 lg:size-8"
                  aria-label="重新整理" title="重新整理" onClick={onRefresh}>
                  <RefreshCw className="size-4" />
                </Button>
              )}
              {/* 統計切換 */}
              <Collapsible open={isStatsExpanded} onOpenChange={setIsStatsExpanded}>
                <CollapsibleTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={cn(
                      'h-11 min-h-[44px] px-2.5 text-sm transition-colors sm:h-8 sm:min-h-0 sm:text-xs',
                      isStatsExpanded
                        ? 'border border-blue-200 bg-blue-100 text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200'
                        : 'border border-transparent text-blue-600 hover:border-blue-200 hover:bg-blue-50 dark:text-blue-300 dark:hover:border-blue-800 dark:hover:bg-blue-950/40'
                    )}
                  >
                    <BarChart3 className="mr-1 h-3.5 w-3.5" />
                    統計
                    {isStatsExpanded ? (
                      <EyeOff className="ml-1 h-3.5 w-3.5" />
                    ) : (
                      <Eye className="ml-1 h-3.5 w-3.5" />
                    )}
                  </Button>
                </CollapsibleTrigger>
              </Collapsible>

              {/* 篩選切換 */}
              <Collapsible open={isFiltersExpanded} onOpenChange={toggleFilters}>
                <CollapsibleTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={cn(
                      'h-11 min-h-[44px] px-2.5 text-sm transition-colors sm:h-8 sm:min-h-0 sm:text-xs',
                      isFiltersExpanded || activeFilterCount > 0
                        ? 'border border-purple-200 bg-purple-100 text-purple-700 dark:border-purple-800 dark:bg-purple-950/60 dark:text-purple-200'
                        : 'border border-transparent text-purple-600 hover:border-purple-200 hover:bg-purple-50 dark:text-purple-300 dark:hover:border-purple-800 dark:hover:bg-purple-950/40'
                    )}
                  >
                    <Filter className="mr-1 h-3.5 w-3.5" />
                    篩選
                    {activeFilterCount > 0 && (
                      <Badge
                        variant="secondary"
                        className="ml-1 h-4 min-w-4 justify-center rounded-full px-1 text-[10px] leading-none tabular-nums"
                      >
                        {activeFilterCount}
                      </Badge>
                    )}
                    {isFiltersExpanded ? (
                      <EyeOff className="ml-1 h-3.5 w-3.5" />
                    ) : (
                      <Eye className="ml-1 h-3.5 w-3.5" />
                    )}
                  </Button>
                </CollapsibleTrigger>
              </Collapsible>

              {/* 結果計數 */}
              <div className="flex items-center gap-2 text-xs">
                <Badge variant="secondary" className="h-6 px-2 text-xs font-medium tabular-nums">
                  {totalItems} 筆{itemType}
                </Badge>
                {selectedCount > 0 && (
                  <Badge variant="default" className="hidden h-6 px-2 text-xs font-medium tabular-nums sm:inline-flex">
                    已選 {selectedCount} 筆
                  </Badge>
                )}
              </div>
            </div>

            {/* 手機／平板 (<1024px)「⋯ 更多」收合選單（避免 768px 攤開 4 顆寬鈕折行） */}
            {mobileMoreMenu && (
              <div className="flex items-center lg:hidden">
                {mobileMoreMenu}
              </div>
            )}

            {/* 桌面 (>=1024px) 完整操作鈕 */}
            <div
              className={cn(
                'flex-wrap items-center gap-2 [&>button]:min-h-11 sm:[&>button]:min-h-0',
                mobileMoreMenu ? 'hidden lg:flex' : 'flex'
              )}
            >
              {actionButtons}
            </div>
          </div>

          {/* 篩選收合時顯示已套用條件（Memory Bridge） */}
          {!isFiltersExpanded && activeFilterChips}
        </CardContent>
      </Card>

      {/* 統計摺疊區 */}
      <Collapsible open={isStatsExpanded} onOpenChange={setIsStatsExpanded}>
        <CollapsibleContent className="space-y-1">
          <Card className="border-blue-200/60 bg-blue-50/40 dark:border-blue-900/60 dark:bg-muted/40 shadow-sm">
            <CardContent className="p-3">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="flex items-center gap-1 text-sm font-medium text-blue-700 dark:text-blue-300">
                  <BarChart3 className="h-4 w-4" />
                  統計資訊
                </h3>
              </div>
              {statsComponent}
            </CardContent>
          </Card>
        </CollapsibleContent>
      </Collapsible>

      {/* 進階篩選摺疊區（維持掛載保留輸入狀態） */}
      <Collapsible open={isFiltersExpanded} onOpenChange={toggleFilters}>
        <CollapsibleContent forceMount={filtersMounted || undefined} hidden={!isFiltersExpanded} className="space-y-1">
          <Card className="border-purple-200/60 bg-purple-50/30 dark:border-purple-900/60 dark:bg-muted/40 shadow-sm">
            <CardContent className="p-3">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="flex items-center gap-1 text-sm font-medium text-foreground">
                  <Filter className="h-4 w-4" />
                  進階篩選條件
                </h3>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-11 min-h-[44px] px-2.5 text-xs text-purple-700 hover:bg-purple-100 dark:text-purple-300 dark:hover:bg-purple-950/60 transition-colors sm:h-7 sm:min-h-0"
                  onClick={onResetFilters}
                  disabled={!onResetFilters}
                >
                  <RotateCcw className="mr-1 h-3.5 w-3.5" />
                  重置
                </Button>
              </div>
              {filtersComponent}
            </CardContent>
          </Card>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
};

export default CompactControlPanel;
