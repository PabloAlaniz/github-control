import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FirstSync } from '@/components/molecules/FirstSync';

const sync = (state) => ({ running: false, progress: null, lastRun: null, error: '', start: vi.fn(), ...state });

describe('FirstSync', () => {
  it('welcomes the operator and follows the first sync', () => {
    render(<FirstSync welcome sync={sync({ running: true, progress: { phase: 'syncing', done: 3, total: 12 } })} />);
    expect(screen.getByRole('heading')).toHaveTextContent('You are set up. Your first sync is running');
    expect(screen.getByText('Checking health, CI and traffic: 3 of 12 repositories')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
  });

  it('says the sync is still finding repositories before it can count them', () => {
    render(<FirstSync sync={sync({ running: true, progress: { phase: 'refreshing', done: 0, total: 0 } })} />);
    expect(screen.getByText('Finding your repositories on GitHub…')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
  });

  it('explains a failed sync and offers to try again', async () => {
    const state = sync({ error: 'GitHub API rate limit exceeded' });
    const onOpenSettings = vi.fn();
    render(<FirstSync sync={state} onOpenSettings={onOpenSettings} />);
    expect(screen.getByText('GitHub API rate limit exceeded')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(state.start).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Open Settings' }));
    expect(onOpenSettings).toHaveBeenCalled();
  });

  it('points to Settings when the token sees nothing', () => {
    render(<FirstSync sync={sync({ lastRun: { repos: { total: 0 } } })} onOpenSettings={() => {}} />);
    expect(screen.getByRole('heading')).toHaveTextContent('This token cannot see any repository');
  });

  it('offers a first sync when none has run', () => {
    render(<FirstSync sync={sync()} />);
    expect(screen.getByRole('heading')).toHaveTextContent('No repositories yet');
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeInTheDocument();
  });
});
