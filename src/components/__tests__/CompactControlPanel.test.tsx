import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import CompactControlPanel from '../CompactControlPanel';

afterEach(cleanup);

const base = { statsComponent: <div>STATS</div>, filtersComponent: <div>FILTERS</div>, actionButtons: null, totalItems: 3, selectedCount: 0, itemType: '訂單' as const };

describe('CompactControlPanel filters section', () => {
  it('opens the filters when defaultFiltersExpanded is set', () => {
    render(<CompactControlPanel {...base} defaultFiltersExpanded />);
    expect(screen.getByText('FILTERS')).toBeInTheDocument();
  });

  it('keeps the filters closed by default', () => {
    render(<CompactControlPanel {...base} />);
    expect(screen.queryByText('FILTERS')).not.toBeInTheDocument();
  });
});
