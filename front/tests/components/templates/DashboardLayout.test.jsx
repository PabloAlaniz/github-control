import React, { useContext } from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { FilterPanelContext, setFilterPanelHidden } from '@/lib/filterPanel';
import { DashboardLayout } from '@/components/templates/DashboardLayout/DashboardLayout';

/** A panel like the real one: it carries the control the layout hands it. */
function Panel() {
  const panel = useContext(FilterPanelContext);
  return <div>Sidebar<button type="button" onClick={panel.hide}>Hide filters</button></div>;
}

describe('DashboardLayout', () => {
  beforeEach(() => setFilterPanelHidden(false));

  it('hides the side panel on request, leaving a way back that takes the focus', () => {
    render(<DashboardLayout sidebar={<Panel />}><div>Content</div></DashboardLayout>);
    expect(screen.queryByRole('button', { name: /Show filters/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Hide filters' }));
    expect(screen.queryByText('Sidebar')).toBeNull();
    const show = screen.getByRole('button', { name: /Show filters/ });
    expect(show).toHaveFocus();

    fireEvent.click(show);
    expect(screen.getByText('Sidebar')).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Filters' })).toHaveFocus();
  });

  it('remembers that the panel was hidden, and counts the filters it still applies', () => {
    setFilterPanelHidden(true);
    render(<DashboardLayout sidebar={<Panel />} filterCount={3}><div>Content</div></DashboardLayout>);
    expect(screen.queryByText('Sidebar')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show filters, 3 active' })).toBeInTheDocument();
  });

  it('offers nothing to show on a page without a side panel', () => {
    setFilterPanelHidden(true);
    render(<DashboardLayout><div>Content</div></DashboardLayout>);
    expect(screen.queryByRole('button', { name: /filters/i })).toBeNull();
  });

  it('closes the panel that slides over the content without hiding the column', () => {
    render(<DashboardLayout sidebar={<Panel />}><div>Content</div></DashboardLayout>);
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const hideButtons = screen.getAllByRole('button', { name: 'Hide filters' });
    expect(hideButtons).toHaveLength(2);
    fireEvent.click(hideButtons[1]);
    expect(screen.getAllByRole('button', { name: 'Hide filters' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Show filters/ })).toBeNull();
  });

  it('renders children', () => {
    render(<DashboardLayout><div>Main Content</div></DashboardLayout>);
    expect(screen.getByText('Main Content')).toBeInTheDocument();
  });

  it('renders stats section when provided', () => {
    render(<DashboardLayout stats={<div>Stats Area</div>}><div>Content</div></DashboardLayout>);
    expect(screen.getByText('Stats Area')).toBeInTheDocument();
  });

  it('renders sidebar when provided', () => {
    render(<DashboardLayout sidebar={<div>Sidebar</div>}><div>Content</div></DashboardLayout>);
    expect(screen.getByText('Sidebar')).toBeInTheDocument();
  });

  it('renders without sidebar', () => {
    const { container } = render(<DashboardLayout><div>Content</div></DashboardLayout>);
    expect(container.querySelector('aside')).toBeNull();
  });

  it('applies custom className', () => {
    const { container } = render(<DashboardLayout className="custom"><div>Content</div></DashboardLayout>);
    expect(container.firstChild).toHaveClass('custom');
  });
});
