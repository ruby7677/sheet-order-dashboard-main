import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import CompactControlPanel from '../CompactControlPanel';

afterEach(cleanup);

const base = { statsComponent: <div>STATS</div>, filtersComponent: <div>FILTERS</div>, actionButtons: null, totalItems: 3, selectedCount: 0, itemType: '訂單' as const };

describe('CompactControlPanel filters section', () => {
  it('keeps the filters closed by default', () => {
    render(<CompactControlPanel {...base} />);
    expect(screen.queryByText('FILTERS')).not.toBeInTheDocument();
  });

  it('keeps filter input state across collapse and re-expand', () => {
    render(<CompactControlPanel {...base} filtersComponent={<input aria-label="search" />} />);
    const toggleButton = screen.getByRole('button', { name: '篩選' });

    fireEvent.click(toggleButton);
    fireEvent.change(screen.getByLabelText('search'), { target: { value: 'abc' } });
    fireEvent.click(toggleButton);
    expect(screen.getByLabelText('search')).not.toBeVisible();
    fireEvent.click(toggleButton);

    const searchInput = screen.getByLabelText('search');
    expect(searchInput).toHaveValue('abc');
    expect(searchInput).toBeVisible();
  });
});
