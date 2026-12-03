import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { GrowthPage } from '@/pages/GrowthPage';
import * as api from '@/lib/api';

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));

vi.mock('@/components/templates/DashboardLayout', () => ({
    DashboardLayout: ({ sidebar, stats }) => (
        <div>
            <div data-testid="sidebar">{sidebar}</div>
            <div data-testid="stats">{stats}</div>
        </div>
    ),
}));

const mockRepos = [
    { fullName: 'acme/api', name: 'api', isPrivate: false, groups: [] },
    { fullName: 'acme/secret', name: 'secret', isPrivate: true, groups: [] },
];
vi.mock('@/hooks', () => ({
    useGithubData: () => ({
        repos: mockRepos, loading: false, groups: [], fetchAll: () => {},
        createGroup: () => {}, deleteGroup: () => {}, addRepoToGroup: () => {},
    }),
}));
vi.mock('@/hooks/useSavedViews', () => ({
    useSavedViews: () => ({ views: [], saveView: () => {}, deleteView: () => {} }),
}));
vi.mock('@/components/molecules/SavedViews', () => ({ SavedViews: () => null }));
vi.mock('@/components/organisms/SidebarPanel', () => ({
    SidebarPanel: ({ repoFilters, onRepoFilterChange }) => (
        <select
            aria-label="Visibility"
            value={repoFilters.visibility}
            onChange={(e) => onRepoFilterChange({ ...repoFilters, visibility: e.target.value })}
        >
            <option value="all">All</option>
            <option value="private">Private</option>
            <option value="none">None</option>
        </select>
    ),
}));
vi.mock('recharts', async () => {
    const actual = await vi.importActual('recharts');
    return { ...actual, ResponsiveContainer: ({ children }) => <div data-testid="chart">{children}</div> };
});

const classes = (autonomous, assisted, manual, bot) => ({ autonomous, assisted, manual, bot });
const pulls = (merged) => ({ opened: merged, merged, closedUnmerged: 0, open: 0, mergeRate: merged ? 100 : null, medianHoursToMerge: null });

const REPORT = {
    days: 30,
    since: '2026-11-03T00:00:00.000Z',
    bucket: 'day',
    current: {
        commits: 12, lines: 1000, net: 400, linesByClass: classes(500, 250, 200, 50), commitsByClass: classes(4, 3, 3, 2),
        autonomousShare: 50, aiShare: 75,
    },
    previous: {
        commits: 8, lines: 600, net: 100, linesByClass: classes(150, 150, 300, 0), commitsByClass: classes(2, 2, 4, 0),
        autonomousShare: 25, aiShare: 50,
    },
    series: [{ date: '2026-12-01', net: 10, ...classes(5, 3, 2, 0) }],
    pullRequests: { autonomous: pulls(3), assisted: pulls(1), manual: pulls(4), bot: pulls(0) },
    agents: [{ agent: 'reviewer', commits: 4, lines: 500, opened: 3, merged: 3, closedUnmerged: 0, open: 0, mergeRate: 100, medianHoursToMerge: 72 }],
    models: [{ model: 'Opus 5.5', commits: 3, lines: 250 }],
    people: [{ login: 'ana', commits: 8, lines: 900, aiShare: 80, medianHoursToMerge: 5 }],
    repos: [{ full_name: 'acme/api', commits: 12, lines: 1000, net: 400, aiShare: 75, autonomousShare: 50 }],
};

const ok = (body) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
const lastBody = () => JSON.parse(api.apiFetch.mock.calls.at(-1)[1].body);

describe('GrowthPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.history.replaceState(null, '', '/growth');
        api.apiFetch.mockImplementation(() => ok(REPORT));
    });

    it('shows the share of AI, the agents, repos, people and models', async () => {
        render(<GrowthPage />);
        expect(await screen.findByText('Written with AI')).toBeInTheDocument();
        expect(screen.getAllByText('75%')).toHaveLength(2); // the KPI and the repo row
        expect(screen.getAllByText('+25 pts vs previous period')).toHaveLength(2);
        expect(screen.getAllByText('1,000')).toHaveLength(2); // the KPI and the repo row
        expect(screen.getByText('+400 net · 12 commits')).toBeInTheDocument();
        expect(screen.getByText('50% by agents or with AI')).toBeInTheDocument();
        expect(screen.getByText('reviewer')).toBeInTheDocument();
        expect(screen.getByText('3 d')).toBeInTheDocument();
        expect(screen.getByText('acme/api')).toBeInTheDocument();
        expect(screen.getByText('ana')).toBeInTheDocument();
        expect(screen.getByText('5 h')).toBeInTheDocument();
        expect(screen.getByText('Opus 5.5')).toBeInTheDocument();
        expect(screen.getByTestId('chart')).toBeInTheDocument();
        expect(lastBody()).toEqual({ days: 30, repos: ['acme/api', 'acme/secret'] });
    });

    it('asks again for another period and for the repos in the filter', async () => {
        render(<GrowthPage />);
        await screen.findByText('Written with AI');
        fireEvent.change(screen.getByLabelText('Period'), { target: { value: '90' } });
        await waitFor(() => expect(lastBody()).toEqual({ days: 90, repos: ['acme/api', 'acme/secret'] }));
        fireEvent.change(screen.getByLabelText('Visibility'), { target: { value: 'private' } });
        await waitFor(() => expect(lastBody()).toEqual({ days: 90, repos: ['acme/secret'] }));
    });

    it('explains that the history comes with the sync when there is none yet', async () => {
        api.apiFetch.mockImplementation(() => ok({
            ...REPORT,
            current: { ...REPORT.current, commits: 0, aiShare: null },
            previous: { ...REPORT.previous, commits: 0 },
            agents: [],
        }));
        render(<GrowthPage />);
        expect(await screen.findByText('No commit history yet')).toBeInTheDocument();
    });

    it('says so when the report fails to load', async () => {
        api.apiFetch.mockImplementation(() => Promise.resolve({ ok: false, status: 500 }));
        render(<GrowthPage />);
        expect(await screen.findByText('Could not load the growth report')).toBeInTheDocument();
        expect(screen.getByText('HTTP 500')).toBeInTheDocument();
    });

    it('shows a dash for shares without data and empty tables with their explanation', async () => {
        api.apiFetch.mockImplementation(() => ok({
            ...REPORT,
            current: { ...REPORT.current, autonomousShare: null },
            agents: [], models: [], people: [],
            pullRequests: { autonomous: pulls(0), assisted: pulls(0), manual: pulls(0), bot: pulls(0) },
        }));
        render(<GrowthPage />);
        await screen.findByText('Written with AI');
        expect(screen.getAllByText('—').length).toBeGreaterThan(0);
        expect(screen.getByText(/No agent signed a change in this period/)).toBeInTheDocument();
        expect(screen.getByText('No commit names a model in this period.')).toBeInTheDocument();
    });
});
