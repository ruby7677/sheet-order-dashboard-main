import React, { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface QuickSearchProps {
  value: string;
  onSearch: (search: string) => void;
  label: string;
  placeholder: string;
}

export default function QuickSearch({ value, onSearch, label, placeholder }: QuickSearchProps) {
  const [searchInput, setSearchInput] = useState(value);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const timer = useRef<number>();
  const cancel = () => window.clearTimeout(timer.current);

  useEffect(() => {
    setSearchInput(value);
    return cancel;
  }, [value]);

  // 鍵盤快捷鍵：按 / 快速聚焦搜尋框（焦點已在輸入控制項內時不干擾）
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const apply = (next: string) => {
    cancel();
    setSearchInput(next.trim());
    onSearch(next.trim());
  };

  const edit = (next: string) => {
    cancel();
    setSearchInput(next);
    if (!composing.current && next.trim() !== value) {
      timer.current = window.setTimeout(() => onSearch(next.trim()), 300);
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!composing.current) apply(searchInput);
  };

  return (
    <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={searchInputRef}
          value={searchInput}
          onChange={(e) => edit(e.target.value)}
          onCompositionStart={() => {
            composing.current = true;
            cancel();
          }}
          onCompositionEnd={(e) => {
            composing.current = false;
            edit(e.currentTarget.value);
          }}
          placeholder={placeholder}
          aria-label={label}
          className="h-11 pl-9 pr-10 text-base lg:h-9 lg:text-sm"
        />
        {searchInput !== '' && (
          <button
            type="button"
            aria-label="清除快速搜尋"
            onClick={() => {
              apply('');
              searchInputRef.current?.focus();
            }}
            className="absolute right-0.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground lg:h-8 lg:w-8"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <Button type="submit" variant="secondary" className="h-11 shrink-0 px-3.5 lg:h-9">
        搜尋
      </Button>
    </form>
  );
}
