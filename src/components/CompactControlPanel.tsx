import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Filter,
  BarChart3,
  Settings,
  Eye,
  EyeOff
} from 'lucide-react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';

interface CompactControlPanelProps {
  // 統計資訊
  statsComponent: React.ReactNode;

  // 篩選器
  filtersComponent: React.ReactNode;

  // 操作按鈕
  actionButtons: React.ReactNode;

  // 統計數據
  totalItems: number;
  selectedCount: number;
  itemType: '訂單' | '客戶';

  // 控制狀態
  defaultExpanded?: boolean;

  // 重置篩選功能
  onResetFilters?: () => void;

}

const CompactControlPanel: React.FC<CompactControlPanelProps> = ({
  statsComponent,
  filtersComponent,
  actionButtons,
  totalItems,
  selectedCount,
  itemType,
  defaultExpanded = false,
  onResetFilters,

}) => {
  const [isStatsExpanded, setIsStatsExpanded] = useState(defaultExpanded);
  const [isFiltersExpanded, setIsFiltersExpanded] = useState(false);
  const [filtersMounted, setFiltersMounted] = useState(false);
  const toggleFilters = (open: boolean) => { setIsFiltersExpanded(open); if (open) setFiltersMounted(true); };

  return (
    <div className="space-y-2 mb-4">
      {/* 主控制欄 - 更緊湊的設計 */}
      <Card className="border border-border/[0.5] shadow-sm">
        <CardContent className="p-2">
          <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2">

            {/* 左側：控制按鈕和統計資訊 */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              {/* 控制按鈕組 */}
              <div className="flex items-center gap-2 pl-12 lg:pl-0">
                {/* 統計卡片摺疊按鈕 */}
                <Collapsible open={isStatsExpanded} onOpenChange={setIsStatsExpanded}>
                  <CollapsibleTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      className={cn(
                        "h-11 min-h-[44px] px-2 text-sm transition-colors sm:text-xs sm:h-7 sm:min-h-0",
                        isStatsExpanded
                          ? "bg-blue-100 text-blue-700 border border-blue-200"
                          : "text-blue-600 hover:bg-blue-50 border border-transparent hover:border-blue-200"
                      )}
                    >
                      <BarChart3 className="h-3 w-3 mr-1" />
                      統計
                      {isStatsExpanded ?
                        <EyeOff className="h-3 w-3 ml-1" /> :
                        <Eye className="h-3 w-3 ml-1" />
                      }
                    </Button>
                  </CollapsibleTrigger>
                </Collapsible>

                {/* 篩選器摺疊按鈕 */}
                <Collapsible open={isFiltersExpanded} onOpenChange={toggleFilters}>
                  <CollapsibleTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      className={cn(
                        "h-11 min-h-[44px] px-2 text-sm transition-colors sm:text-xs sm:h-7 sm:min-h-0",
                        isFiltersExpanded
                          ? "bg-purple-100 text-purple-700 border border-purple-200"
                          : "text-purple-600 hover:bg-purple-50 border border-transparent hover:border-purple-200"
                      )}
                    >
                      <Filter className="h-3 w-3 mr-1" />
                      篩選
                      {isFiltersExpanded ?
                        <EyeOff className="h-3 w-3 ml-1" /> :
                        <Eye className="h-3 w-3 ml-1" />
                      }
                    </Button>
                  </CollapsibleTrigger>
                </Collapsible>
              </div>

              {/* 統計數字 - 更緊湊的設計 */}
              <div className="flex items-center gap-3 text-xs">
                <div className="flex items-center gap-1">
                  <span className="text-muted-foreground">篩選結果:</span>
                  <Badge variant="secondary" className="h-5 px-2 text-xs font-medium">
                    {totalItems} 筆{itemType}
                  </Badge>
                </div>
                {selectedCount > 0 && (
                  <div className="flex items-center gap-1">
                    <span className="text-muted-foreground">已選擇:</span>
                    <Badge variant="destructive" className="h-5 px-2 text-xs font-medium">
                      {selectedCount} 筆
                    </Badge>
                  </div>
                )}
              </div>
            </div>

            {/* 右側：操作按鈕 - 更緊湊的佈局 */}
            <div className="flex flex-wrap gap-2 items-center [&>button]:min-h-11 sm:[&>button]:min-h-0">
              {actionButtons}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 統計卡片摺疊區域 - 優化設計 */}
      <Collapsible open={isStatsExpanded} onOpenChange={setIsStatsExpanded}>
        <CollapsibleContent className="space-y-1">
          <Card className="border-blue-200/[0.6] bg-blue-50/40 shadow-sm">
            <CardContent className="p-3">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-blue-700 flex items-center gap-1">
                  <BarChart3 className="h-4 w-4" />
                  統計資訊
                </h3>
              </div>
              {statsComponent}
            </CardContent>
          </Card>
        </CollapsibleContent>
      </Collapsible>

      {/* 篩選器摺疊區域 - 優化設計 */}
      <Collapsible open={isFiltersExpanded} onOpenChange={toggleFilters}>
        {/* Mount on first open, then stay mounted so the filter form keeps the values the list is filtered by. */}
        <CollapsibleContent forceMount={filtersMounted || undefined} hidden={!isFiltersExpanded} className="space-y-1">
          <Card className="border-purple-200/[0.6] bg-purple-50/40 shadow-sm">
            <CardContent className="p-3">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-medium text-foreground flex items-center gap-1">
                  <Filter className="h-4 w-4" />
                  篩選條件
                </h3>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-11 min-h-[44px] px-2 text-xs text-purple-600 hover:bg-purple-100 transition-colors sm:h-6 sm:min-h-0"
                  onClick={onResetFilters}
                  disabled={!onResetFilters}
                >
                  <Settings className="h-3 w-3 mr-1" />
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
