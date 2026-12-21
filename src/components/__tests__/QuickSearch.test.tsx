import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import QuickSearch from '../QuickSearch';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('waits 300 ms after IME composition, and slash focuses search', () => {
  const onSearch = vi.fn();
  render(<QuickSearch label="快搜" placeholder="" value="" onSearch={onSearch} />);
  const input = screen.getByLabelText('快搜');
  fireEvent.keyDown(window, { key: '/' });
  expect(input).toHaveFocus();
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: '林' } });
  vi.advanceTimersByTime(500);
  fireEvent.compositionEnd(input);
  vi.advanceTimersByTime(299);
  expect(onSearch).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(onSearch).toHaveBeenCalledWith('林');
});

it('cancels pending edits on submit, clear and parent reset', () => {
  const onSearch = vi.fn();
  const props = { label: '快搜', placeholder: '', value: 'old', onSearch };
  const view = render(<QuickSearch {...props} />);
  const input = screen.getByLabelText('快搜');
  fireEvent.change(input, { target: { value: ' new ' } });
  fireEvent.submit(input.closest('form')!);
  vi.advanceTimersByTime(500);
  expect(onSearch).toHaveBeenCalledWith('new');
  fireEvent.change(input, { target: { value: 'cancel' } });
  fireEvent.click(screen.getByLabelText('清除快速搜尋'));
  vi.advanceTimersByTime(500);
  expect(onSearch).toHaveBeenLastCalledWith('');
  fireEvent.change(input, { target: { value: 'cancel' } });
  view.rerender(<QuickSearch {...props} value="" />);
  vi.advanceTimersByTime(500);
  expect(input).toHaveValue('');
  expect(onSearch).toHaveBeenCalledTimes(2);
});
