import React from 'react';
import { useTheme } from 'next-themes';
import { Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type ThemePreference = 'system' | 'light' | 'dark';

const NEXT_THEME: Record<ThemePreference, ThemePreference> = {
  system: 'dark',
  dark: 'light',
  light: 'system',
};

const THEME_LABEL: Record<ThemePreference, string> = {
  system: '系統',
  light: '淺色',
  dark: '深色',
};

interface ThemeToggleProps {
  /** compact 僅顯示圖示（用於行動頂部列與收合側欄）；否則顯示圖示＋目前主題名稱 */
  compact?: boolean;
  className?: string;
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({ compact = false, className }) => {
  const { theme, setTheme } = useTheme();
  const current: ThemePreference =
    theme === 'light' || theme === 'dark' || theme === 'system' ? theme : 'system';
  const next = NEXT_THEME[current];

  const Icon = current === 'dark' ? Moon : current === 'light' ? Sun : Monitor;
  const ariaLabel = `外觀主題：${THEME_LABEL[current]}（點擊切換為${THEME_LABEL[next]}）`;

  return (
    <Button
      type="button"
      variant="outline"
      size={compact ? 'icon' : 'sm'}
      onClick={() => setTheme(next)}
      aria-label={ariaLabel}
      title={ariaLabel}
      className={cn(
        compact ? 'h-11 w-11 shrink-0 lg:h-9 lg:w-9' : 'h-10 w-full justify-start gap-2 px-3',
        className
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      {!compact && <span className="text-sm">主題：{THEME_LABEL[current]}</span>}
    </Button>
  );
};

export default ThemeToggle;
