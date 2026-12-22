import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { DependenciesPage } from '@/pages/DependenciesPage';
import * as router from 'react-router-dom';
import * as api from '@/lib/api';

vi.mock('react-router-dom', () => ({ useNavigate: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));

// The repo list the sidebar filters. Empty: no list, so the page covers every repo.
let mockRepos = [];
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
            <option value="public">Public</option>
        </select>
    ),
}));

const payload = {
    repos_synced: 2,
    packages: [
        {
            ecosystem: 'npm', name: 'react', repo_count: 2, majors: ['17', '18'], divergent: true,
            usages: [
                { repo: 'me/a', version: '^17.0.2', major: '17', scope: 'prod', manifest: 'package.json' },
                { repo: 'me/b', version: '^18.2.0', major: '18', scope: 'prod', manifest: 'package.json' },
            ],
        },
        {
            ecosystem: 'npm', name: 'vitest', repo_count: 2, majors: ['1'], divergent: false,
            usages: [
                { repo: 'me/a', version: '^1.6.0', major: '1', scope: 'dev', manifest: 'package.json' },
                { repo: 'me/b', version: '^1.6.0', major: '1', scope: 'dev', manifest: 'package.json' },
            ],
        },
        {
            ecosystem: 'pypi', name: 'fastapi', repo_count: 1, majors: ['0.110'], divergent: false,
            usages: [{ repo: 'me/c', version: '>=0.110', major: '0.110', scope: 'prod', manifest: 'pyproject.toml' }],
        },
    ],
    runtimes: [
        { repo: 'me/a', name: 'node', version: '18', source: '.nvmrc', release: '18', eolDate: '2025-04-30', eol: true },
        { repo: 'me/b', name: 'node', version: '22', source: '.nvmrc', release: '22', eolDate: '2027-04-30', eol: false },
        { repo: 'me/c', name: 'go', version: '1.22', source: 'go.mod', release: '1.22', eolDate: null, eol: null },
    ],
};
const respond = (body, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) });
const packageNames = () => within(screen.getByRole('table', { name: 'Packages' })).getAllByRole('button', { expanded: false }).map(b => b.textContent);

describe('DependenciesPage', () => {
    const navigate = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
        mockRepos = [];
        window.history.replaceState(null, '', '/dependencies');
        router.useNavigate.mockReturnValue(navigate);
        api.apiFetch.mockReturnValue(respond(payload));
    });

    it('shows stats, runtimes and packages', async () => {
        render(<DependenciesPage />);

        await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());
        expect(api.apiFetch).toHaveBeenCalledWith('/api/dependencies');
        expect(screen.getByText('EOL since 2025-04-30')).toBeInTheDocument();
        expect(screen.getByText('Supported until 2027-04-30')).toBeInTheDocument();
        expect(screen.getByText('unknown')).toBeInTheDocument();
        expect(screen.getByText('divergent')).toBeInTheDocument();
        expect(screen.getByText('3 packages')).toBeInTheDocument();
        expect(within(screen.getByText('EOL runtimes').closest('div')).getByText('1')).toBeInTheDocument();
    });

    describe('with the repo filters of the sidebar', () => {
        const posted = (path) => api.apiFetch.mock.calls.filter(([url, init]) => url === path && init?.method === 'POST').map(([, init]) => JSON.parse(init.body));

        beforeEach(() => {
            mockRepos = [
                { fullName: 'me/a', name: 'a', isPrivate: false, groups: [] },
                { fullName: 'me/b', name: 'b', isPrivate: true, groups: [] },
            ];
        });

        it('asks for the inventory of the repos the filters leave, and says how many they are', async () => {
            render(<DependenciesPage />);
            await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());
            expect(posted('/api/dependencies')).toEqual([{ repos: ['me/a', 'me/b'] }]);
            expect(screen.getByText(/2 of 2 repos in the current filter/)).toBeInTheDocument();

            fireEvent.change(screen.getByLabelText('Visibility'), { target: { value: 'private' } });
            await waitFor(() => expect(posted('/api/dependencies')).toHaveLength(2));
            expect(posted('/api/dependencies')[1]).toEqual({ repos: ['me/b'] });
            expect(screen.getByText(/1 of 2 repos in the current filter/)).toBeInTheDocument();
            expect(window.location.search).toBe('?vis=private');
        });

        it('limits the vulnerabilities and the package finder to the same repos', async () => {
            api.apiFetch.mockImplementation((path) => (
                path === '/api/dependencies/vulnerabilities' ? respond({ enabled: true, repos_checked: 0, items: [] })
                    : path === '/api/dependencies/locate' ? respond({ query: 'lodash', exact: true, repos: 0, locations: [] })
                        : path === '/api/dependencies/unused' ? respond({ repos: [] })
                            : respond({
                                ...payload, locked: { repos: 1, packages: 3 },
                                packages: payload.packages.map((pkg) => ({ ...pkg, imports: { files: 1, sites: 1, test_files: 0, repos_read: 1 } })),
                            })
            ));
            render(<DependenciesPage />);
            await waitFor(() => expect(posted('/api/dependencies/vulnerabilities')).toEqual([{ repos: ['me/a', 'me/b'] }]));
            expect(posted('/api/dependencies/unused')).toEqual([{ repos: ['me/a', 'me/b'] }]);

            fireEvent.change(screen.getByLabelText('Package name'), { target: { value: 'lodash' } });
            fireEvent.submit(screen.getByRole('search', { name: 'Find a package' }));
            await waitFor(() => expect(posted('/api/dependencies/locate')).toEqual([{ name: 'lodash', repos: ['me/a', 'me/b'] }]));
        });

        it('asks for nothing, and says so, when the filters leave no repo', async () => {
            mockRepos = [{ fullName: 'me/a', name: 'a', isPrivate: false, groups: [] }];
            window.history.replaceState(null, '', '/dependencies?vis=private');
            render(<DependenciesPage />);

            expect(await screen.findByText('No repos match the current filter')).toBeInTheDocument();
            expect(api.apiFetch).not.toHaveBeenCalled();
        });

        it('tells an empty filter result from an instance without dependency data', async () => {
            window.history.replaceState(null, '', '/dependencies?vis=private');
            api.apiFetch.mockReturnValue(respond({ repos_synced: 0, packages: [], runtimes: [] }));
            render(<DependenciesPage />);
            expect(await screen.findByText('No dependency data for the repos in the current filter')).toBeInTheDocument();
        });
    });

    it('filters by search, ecosystem and toggles', async () => {
        render(<DependenciesPage />);
        await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());

        fireEvent.change(screen.getByPlaceholderText('Search packages...'), { target: { value: 'fast' } });
        expect(packageNames()).toEqual(['fastapi']);
        fireEvent.change(screen.getByPlaceholderText('Search packages...'), { target: { value: '' } });

        fireEvent.change(screen.getByLabelText('Ecosystem'), { target: { value: 'pypi' } });
        expect(packageNames()).toEqual(['fastapi']);
        fireEvent.change(screen.getByLabelText('Ecosystem'), { target: { value: 'all' } });

        fireEvent.click(screen.getByLabelText('Used in 2+ repos'));
        expect(packageNames()).toEqual(['react', 'vitest']);

        fireEvent.click(screen.getByLabelText('Divergent majors only'));
        expect(packageNames()).toEqual(['react']);

        fireEvent.change(screen.getByPlaceholderText('Search packages...'), { target: { value: 'zzz' } });
        expect(screen.getByText('No packages match')).toBeInTheDocument();
    });

    it('expands a package to show which repo uses which version', async () => {
        render(<DependenciesPage />);
        await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());

        fireEvent.click(screen.getByText('react'));
        expect(screen.getByText('^17.0.2')).toBeInTheDocument();
        expect(screen.getByText('^18.2.0')).toBeInTheDocument();

        fireEvent.click(screen.getByText('react'));
        expect(screen.queryByText('^17.0.2')).not.toBeInTheDocument();
    });

    it('groups runtimes by name and release, and opens a release to show its repos', async () => {
        api.apiFetch.mockReturnValue(respond({
            ...payload,
            runtimes: [
                ...payload.runtimes,
                { repo: 'me/d', name: 'node', version: '>=18.17', source: 'package.json', release: '18', eolDate: '2025-04-30', eol: true },
                { repo: 'me/e', name: 'node', version: 'lts/*', source: 'apps/web/.nvmrc', release: null, eolDate: null, eol: null },
            ],
        }));
        render(<DependenciesPage />);
        const table = within(await screen.findByRole('table', { name: 'Runtimes' }));

        expect(table.getAllByRole('rowgroup').slice(1).map(group => within(group).getAllByRole('row')[0].textContent)).toEqual([
            'go1 repo', 'node4 repos · 2 past end of life',
        ]);
        expect(table.getAllByRole('button').map(b => b.textContent)).toEqual(['1.22', '18', '22', 'Version not read']);
        expect(table.getByRole('button', { name: '18' }).closest('tr')).toHaveTextContent('2EOL since 2025-04-30');
        expect(table.queryByText('me/d')).not.toBeInTheDocument();

        fireEvent.click(table.getByRole('button', { name: '18' }));
        expect(table.getByRole('button', { name: '18' })).toHaveAttribute('aria-expanded', 'true');
        expect(table.getByText('me/d').closest('li')).toHaveTextContent('me/d>=18.17package.json');
        expect(table.getByText('me/a')).toBeInTheDocument();
        expect(table.queryByText('me/b')).not.toBeInTheDocument();

        fireEvent.click(table.getByRole('button', { name: '18' }));
        expect(table.queryByText('me/d')).not.toBeInTheDocument();
    });

    it('opens one row of a runtime without opening another that starts at the same release', async () => {
        api.apiFetch.mockReturnValue(respond({
            ...payload,
            runtimes: [
                { repo: 'me/x', name: 'node', version: '20', source: '.nvmrc', release: '20', supports: '20', runs: ['20'], eolDate: '2026-04-30', eol: true },
                { repo: 'me/y', name: 'node', version: '>=20', source: 'package.json', release: '20', supports: '20+', open: true, runs: [], eolDate: null, eol: null },
                { repo: 'me/z', name: 'node', version: '20 - 22', source: 'package.json', release: '20', supports: '20 - 22', runs: [], eolDate: '2027-04-30', eol: false },
            ],
        }));
        render(<DependenciesPage />);
        const table = within(await screen.findByRole('table', { name: 'Runtimes' }));

        fireEvent.click(table.getByRole('button', { name: '20+' }));

        expect(table.getByRole('button', { name: '20+' })).toHaveAttribute('aria-expanded', 'true');
        expect(table.getByRole('button', { name: '20' })).toHaveAttribute('aria-expanded', 'false');
        expect(table.getByRole('button', { name: '20 - 22' })).toHaveAttribute('aria-expanded', 'false');
        expect(table.getByText('me/y')).toBeInTheDocument();
        expect(table.queryByText('me/x')).not.toBeInTheDocument();
        expect(table.queryByText('me/z')).not.toBeInTheDocument();
    });

    it('explains how to get data when nothing was synced', async () => {
        api.apiFetch.mockReturnValue(respond({ repos_synced: 0, packages: [], runtimes: [] }));
        render(<DependenciesPage />);
        await waitFor(() => expect(screen.getByText('No dependency data yet')).toBeInTheDocument());
    });

    it('hides the runtime table when no repo declares one', async () => {
        api.apiFetch.mockReturnValue(respond({ ...payload, runtimes: [] }));
        render(<DependenciesPage />);
        await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());
        expect(screen.queryByText('Runtimes')).not.toBeInTheDocument();
    });

    it('shows an error with retry', async () => {
        api.apiFetch.mockReturnValueOnce(respond({}, false));
        render(<DependenciesPage />);
        await waitFor(() => expect(screen.getByText('Failed to fetch dependencies')).toBeInTheDocument());

        fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
        await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());
    });

    it('navigates back', async () => {
        render(<DependenciesPage />);
        fireEvent.click(screen.getByText('Back'));
        expect(navigate).toHaveBeenCalledWith('/');
    });

    describe('lockfiles', () => {
        const locked = {
            ...payload, locked: { repos: 2, packages: 1840 },
            packages: payload.packages.map((pkg, i) => (i === 0
                ? { ...pkg, usages: pkg.usages.map((usage, j) => ({ ...usage, resolved: j === 0 ? ['17.0.2'] : ['18.3.1', '18.2.0'] })) }
                : pkg)),
        };
        const located = {
            query: 'lodash', exact: true, repos: 2,
            locations: [
                { repo: 'me/a', ecosystem: 'npm', name: 'lodash', versions: ['4.17.20', '4.17.21'], direct: false },
                { repo: 'me/b', ecosystem: 'npm', name: 'lodash', versions: ['4.17.21'], direct: true },
            ],
        };
        const mock = (locate = () => respond(located)) => api.apiFetch.mockImplementation((path) => (
            path.startsWith('/api/dependencies/locate') ? locate(path) : respond(locked)
        ));

        it('shows how many packages are pinned and the resolved version of each use', async () => {
            mock();
            render(<DependenciesPage />);

            expect(await screen.findByText('1,840')).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', { name: /react/ }));
            expect(screen.getByText('→ 17.0.2')).toBeInTheDocument();
            expect(screen.getByText('→ 18.3.1, 18.2.0')).toBeInTheDocument();
        });

        it('finds a package anywhere, telling declared from transitive', async () => {
            mock();
            render(<DependenciesPage />);
            const finder = await screen.findByRole('search', { name: 'Find a package' });

            expect(within(finder).getByRole('button', { name: /Find/ })).toBeDisabled();
            fireEvent.change(within(finder).getByLabelText('Package name'), { target: { value: ' lodash ' } });
            fireEvent.submit(finder);

            expect(await screen.findByText('“lodash” is in 2 repos.')).toBeInTheDocument();
            expect(api.apiFetch).toHaveBeenCalledWith('/api/dependencies/locate?name=lodash');
            expect(screen.getByText('4.17.20, 4.17.21').closest('tr')).toHaveTextContent('me/a');
            expect(screen.getByText('4.17.20, 4.17.21').closest('tr')).toHaveTextContent('transitive');
            expect(screen.getByText('declared')).toBeInTheDocument();
        });

        it('says when a package is nowhere, or when only similar names exist', async () => {
            mock(() => respond({ query: 'left-pad', exact: false, repos: 0, locations: [] }));
            render(<DependenciesPage />);
            const finder = await screen.findByRole('search', { name: 'Find a package' });
            fireEvent.change(within(finder).getByLabelText('Package name'), { target: { value: 'left-pad' } });
            fireEvent.submit(finder);
            expect(await screen.findByText('“left-pad” is not in any lockfile.')).toBeInTheDocument();

            mock(() => respond({ ...located, query: 'loda', exact: false }));
            fireEvent.change(within(finder).getByLabelText('Package name'), { target: { value: 'loda' } });
            fireEvent.submit(finder);
            expect(await screen.findByText(/No package is called exactly “loda”/)).toBeInTheDocument();
        });

        it('shows why a lookup failed, and no finder when no repo has a lockfile', async () => {
            mock(() => respond({ error: 'boom' }, false));
            const { unmount } = render(<DependenciesPage />);
            const finder = await screen.findByRole('search', { name: 'Find a package' });
            fireEvent.change(within(finder).getByLabelText('Package name'), { target: { value: 'lodash' } });
            fireEvent.submit(finder);
            expect(await screen.findByRole('alert')).toHaveTextContent('boom');
            unmount();

            api.apiFetch.mockImplementation(() => respond(payload));
            render(<DependenciesPage />);
            await screen.findByText('Runtimes');
            expect(screen.queryByRole('search', { name: 'Find a package' })).not.toBeInTheDocument();
        });
    });

    describe('known vulnerabilities', () => {
        const locked = { ...payload, locked: { repos: 2, packages: 300 } };
        const item = (n, severity, extra = {}) => ({
            id: `GHSA-${n}`, aliases: [`CVE-2025-${n}`], ecosystem: 'npm', name: `pkg${n}`, version: '1.0.0', severity,
            summary: `Problem ${n}`, fixed: '1.0.1', url: `https://osv.dev/vulnerability/GHSA-${n}`, repos: ['me/a'], ...extra,
        });
        const found = {
            enabled: true, repos_checked: 2, repos_affected: 1, packages_checked: 1300, total: 18, truncated: ['me/a'],
            bySeverity: { critical: 1, high: 17, moderate: 0, low: 0, unknown: 0 },
            items: [item(0, 'critical', { fixed: null, aliases: [], repos: ['me/a', 'me/b'] }), ...Array.from({ length: 17 }, (_, i) => item(i + 1, 'high'))],
        };
        const mock = (body, ok = true) => api.apiFetch.mockImplementation((path) => (
            path === '/api/dependencies/vulnerabilities' ? respond(body, ok) : respond(locked)
        ));
        const table = () => screen.getByText('Known vulnerabilities').closest('div').parentElement;

        it('lists them worst first, filters by severity and shows the rest on demand', async () => {
            mock(found);
            render(<DependenciesPage />);

            expect(await screen.findByText('18 in 1 of 2 repos · 1,300 pinned versions checked')).toBeInTheDocument();
            expect(screen.getByRole('link', { name: 'GHSA-0' })).toHaveAttribute('href', 'https://osv.dev/vulnerability/GHSA-0');
            expect(screen.getByRole('link', { name: 'CVE-2025-1' })).toBeInTheDocument();
            expect(screen.getByText('no fix known')).toBeInTheDocument();
            expect(within(table()).getAllByRole('link', { name: 'Open me/a on GitHub' })[0]).toHaveAttribute('href', 'https://github.com/me/a');
            expect(within(table()).getAllByRole('link', { name: 'Open me/b on GitHub' })[0]).toHaveAttribute('href', 'https://github.com/me/b');
            expect(screen.getByText(/Too many findings to list in full for: me\/a/)).toBeInTheDocument();
            expect(within(table()).getAllByRole('row')).toHaveLength(16);

            fireEvent.click(screen.getByRole('button', { name: 'Show all 18' }));
            expect(within(table()).getAllByRole('row')).toHaveLength(19);

            const severities = screen.getByRole('group', { name: 'Severity' });
            expect(within(severities).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'critical 1', 'high 17']);
            fireEvent.click(within(severities).getByRole('button', { name: 'critical 1' }));
            expect(within(table()).getAllByRole('row')).toHaveLength(2);
        });

        it('says when nothing was found, when it is waiting for a sync, and how to turn it on', async () => {
            mock({ ...found, total: 0, items: [], repos_affected: 0, truncated: [] });
            const { unmount } = render(<DependenciesPage />);
            expect(await screen.findByText(/None found · 1,300 pinned versions checked/)).toBeInTheDocument();
            unmount();

            mock({ enabled: true, repos_checked: 0, items: [] });
            const second = render(<DependenciesPage />);
            expect(await screen.findByText(/Results appear after the next sync/)).toBeInTheDocument();
            second.unmount();

            mock({ enabled: false, repos_checked: 0, items: [] });
            render(<DependenciesPage />);
            expect(await screen.findByText(/known_vulnerabilities: true/)).toBeInTheDocument();
        });

        it('stays out of the way when it cannot be read', async () => {
            mock({ error: 'boom' }, false);
            render(<DependenciesPage />);
            await screen.findByText('Find a package anywhere');
            expect(screen.queryByText('Known vulnerabilities')).not.toBeInTheDocument();
        });
    });

    it('marks own packages, filters by them and counts the pinned versions', async () => {
        api.apiFetch.mockReturnValue(respond({
            ...payload,
            packages: [
                { ...payload.packages[0], resolved_versions: ['17.0.2', '18.3.1'] },
                { ecosystem: 'npm', name: '@acme/ui', own: true, repo_count: 1, majors: ['2'], divergent: false, resolved_versions: [], usages: [{ repo: 'me/a', version: '^2.0.0', major: '2', scope: 'prod', manifest: 'package.json' }] },
            ],
        }));
        render(<DependenciesPage />);
        await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());

        expect(screen.getByText('own')).toBeInTheDocument();
        expect(screen.getByTitle('17.0.2, 18.3.1')).toHaveTextContent('2');
        expect(screen.getByTitle('No lockfile pins it')).toBeInTheDocument();

        fireEvent.click(screen.getByLabelText('Own packages only'));
        expect(packageNames()).toEqual(['@acme/uiown']);
    });

    it('offers no own-package filter when the policy names none', async () => {
        render(<DependenciesPage />);
        await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());
        expect(screen.queryByLabelText('Own packages only')).not.toBeInTheDocument();
    });

    it('shows how many files import each package and filters the rarely imported ones', async () => {
        api.apiFetch.mockReturnValue(respond({
            ...payload,
            packages: [
                {
                    ...payload.packages[0], imports: { files: 40, sites: 55, test_files: 12, repos_read: 2 },
                    usages: [{ ...payload.packages[0].usages[0], imports: { files: 40, sites: 55, test_files: 12 } }],
                },
                { ...payload.packages[1], imports: { files: 0, sites: 0, test_files: 0, repos_read: 1 } },
                { ...payload.packages[2], imports: { files: 1, sites: 1, test_files: 0, repos_read: 1 } },
            ],
        }));
        render(<DependenciesPage />);
        await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());

        expect(screen.getByText('40 files')).toHaveAttribute('title', '55 import statements · 12 files more in tests · read in 2 repos');
        expect(screen.getByText('1 file')).toBeInTheDocument();
        expect(screen.getByText('none found')).toBeInTheDocument();

        fireEvent.click(screen.getByText('react'));
        expect(screen.getByText('imported in 40 files')).toBeInTheDocument();

        fireEvent.click(screen.getByLabelText('Imported in 2 files or fewer'));
        expect(screen.queryByText('react')).not.toBeInTheDocument();
        expect(screen.getByText('fastapi')).toBeInTheDocument();
        expect(screen.getByText('vitest')).toBeInTheDocument();
    });

    it('shows a minimum runtime version as what is supported, without calling the repo past its end of life', async () => {
        api.apiFetch.mockReturnValue(respond({
            ...payload,
            runtimes: [
                { repo: 'me/a', name: 'node', version: '>=20', source: 'package.json', release: '20', supports: '20+', open: true, eolDate: null, eol: null, minEolDate: '2026-04-30', min_eol: true },
                { repo: 'me/b', name: 'node', version: '20', source: '.nvmrc', release: '20', supports: '20', open: false, eolDate: '2026-04-30', eol: true, minEolDate: null, min_eol: null },
            ],
        }));
        render(<DependenciesPage />);
        const table = within(await screen.findByRole('table', { name: 'Runtimes' }));

        expect(table.getByRole('button', { name: '20+' }).closest('tr')).toHaveTextContent('no upper limit');
        expect(table.getByRole('button', { name: '20+' }).closest('tr')).toHaveTextContent('allows 20, EOL since 2026-04-30');
        expect(table.getByRole('button', { name: '20' }).closest('tr')).toHaveTextContent('EOL since 2026-04-30');
        expect(table.getByText(/1 past end of life/)).toBeInTheDocument();
        expect(within(screen.getByText('EOL runtimes').closest('div')).getByText('1')).toBeInTheDocument();
    });

    it('shows what a repo runs in place of the range it declares, with where each was read', async () => {
        api.apiFetch.mockReturnValue(respond({
            ...payload,
            runtimes: [
                { repo: 'me/a', name: 'node', version: '>=20', source: 'package.json', release: '20', supports: '20+', open: true, runs: ['26'], runsIn: ['Dockerfile', '.github/workflows/ci.yml'], eolDate: '2029-04-30', eol: false, minEolDate: null, min_eol: null },
                { repo: 'me/b', name: 'node', version: '>=18', source: 'package.json', release: '18', supports: '18+', open: true, runs: ['18', '22'], runsIn: ['.github/workflows/ci.yml'], eolDate: '2027-04-30', eol: false, minEolDate: '2025-04-30', min_eol: true },
                { repo: 'me/c', name: 'node', version: '18', source: '.nvmrc', role: 'runs', release: '18', supports: '18', open: false, runs: ['18'], runsIn: ['.nvmrc'], eolDate: '2025-04-30', eol: true, minEolDate: null, min_eol: null },
            ],
        }));
        render(<DependenciesPage />);
        const table = within(await screen.findByRole('table', { name: 'Runtimes' }));

        // "node >=20" running 26 is a supported release, not a floor with nothing known.
        const current = table.getByRole('button', { name: '26' });
        expect(current.closest('tr')).toHaveTextContent('Supported until 2029-04-30');
        expect(table.queryByText('no upper limit')).not.toBeInTheDocument();
        expect(table.getByRole('button', { name: '18, 22' }).closest('tr')).toHaveTextContent('also runs 18, EOL since 2025-04-30');
        expect(table.getByRole('button', { name: '18' }).closest('tr')).toHaveTextContent('EOL since 2025-04-30');

        fireEvent.click(current);
        const detail = table.getByText('me/a').closest('li');
        expect(detail).toHaveTextContent('runs 26');
        expect(detail).toHaveTextContent('Dockerfile, .github/workflows/ci.yml');
        expect(detail).toHaveTextContent('supports >=20 package.json');

        // A version file is what runs and all there is: nothing more to say it supports.
        fireEvent.click(table.getByRole('button', { name: '18' }));
        expect(table.getByText('me/c').closest('li')).toHaveTextContent('runs 18');
        expect(table.getByText('me/c').closest('li')).not.toHaveTextContent('supports');
    });

    describe('declared and never imported', () => {
        const [react, vitest, fastapi] = payload.packages;
        const withImports = { ...payload, packages: [{ ...react, imports: { files: 0, sites: 0, test_files: 0, kind: 'none', repos_read: 2, unused_repos: 1 } }, vitest, fastapi] };
        const unused = {
            repos_read: 3,
            repos: [
                {
                    repo: 'me/a',
                    packages: [
                        { ecosystem: 'npm', name: 'moment', version: '^2.30.0', scope: 'prod', manifest: 'package.json', tree: { brings: 1, exclusive: 1 } },
                        { ecosystem: 'npm', name: 'react', version: '^17.0.2', scope: 'prod', manifest: 'package.json', tree: { brings: 4, exclusive: 2 } },
                    ],
                    together: { tree: 40, removed: 5, vulnerabilities: 2 },
                },
                { repo: 'me/b', packages: [{ ecosystem: 'npm', name: 'left-pad', version: '^1.3.0', scope: 'prod', manifest: 'package.json', tree: null }], together: { tree: 12, removed: 0, vulnerabilities: 0 } },
                { repo: 'me/c', packages: [{ ecosystem: 'pypi', name: 'six', version: '*', scope: 'prod', manifest: 'requirements.txt', tree: null }], together: null },
            ],
        };
        const removal = {
            repo: 'me/a', available: true, packages: [], tree: 40, remaining: 35, vulnerabilities: [], truncated: false,
            removed: ['moment', 'react', 'scheduler', 'loose-envify', 'js-tokens'].map(name => ({ ecosystem: 'npm', name, version: '1.0.0' })),
        };
        const mock = (list = unused, inventory = withImports) => api.apiFetch.mockImplementation((path) => (
            path === '/api/dependencies/unused' ? respond(list) : path.startsWith('/api/dependencies/removal') ? respond(removal) : respond(inventory)
        ));

        it('lists per repo what nothing imports, and what removing all of it would take off', async () => {
            mock();
            render(<DependenciesPage />);
            const table = within(await screen.findByRole('table', { name: 'Unused dependencies' }));

            expect(screen.getByText(/4 packages across 3 repos/)).toBeInTheDocument();
            expect(table.getByText('me/a').closest('tr')).toHaveTextContent('moment, react');
            expect(table.getByText('me/a').closest('tr')).toHaveTextContent('takes 5 packages of 40 · 2 known vulnerabilities');
            // Nothing would leave: there is nothing to show.
            expect(table.getByText('me/b').closest('tr')).toHaveTextContent('takes 0 packages of 12');
            expect(table.getByText('me/c').closest('tr')).toHaveTextContent('no tree');
            expect(table.getAllByRole('button')).toHaveLength(1);
        });

        it('says so when a repo has more of them than one request works out', async () => {
            const packages = Array.from({ length: 60 }, (_, i) => ({ ecosystem: 'npm', name: `left-${i}`, version: '^1.0.0', scope: 'prod', manifest: 'package.json', tree: null }));
            mock({ repos_read: 1, repos: [{ repo: 'me/a', packages, together: { tree: 400, removed: 90, vulnerabilities: 0 } }] });
            render(<DependenciesPage />);
            fireEvent.click(await screen.findByRole('button', { name: 'Show what would leave me/a' }));

            const status = (await screen.findByText(/Removing them would take/)).closest('[role="status"]');
            expect(status).toHaveTextContent('worked out for the first 50 of the 60');
            const [asked] = api.apiFetch.mock.calls.map(([path]) => path).filter(path => path.startsWith('/api/dependencies/removal'));
            expect(asked.split('package=')).toHaveLength(51);
        });

        it('shows what would leave a repo without all of them, asked for at once', async () => {
            mock();
            render(<DependenciesPage />);
            fireEvent.click(await screen.findByRole('button', { name: 'Show what would leave me/a' }));

            const status = (await screen.findByText(/Removing them would take/)).closest('[role="status"]');
            expect(api.apiFetch).toHaveBeenCalledWith('/api/dependencies/removal?repo=me%2Fa&package=npm%3Amoment&package=npm%3Areact');
            expect(status).toHaveTextContent('Removing them would take 5 packages of 40 off the tree of me/a:');
            expect(status).toHaveTextContent('moment 1.0.0, react 1.0.0, scheduler 1.0.0');

            expect(status).not.toHaveTextContent('worked out for the first');

            fireEvent.click(screen.getByRole('button', { name: 'Hide what would leave me/a' }));
            expect(screen.queryByText(/Removing them would take/)).not.toBeInTheDocument();
        });

        it('names the first packages of a long list, and shows the first repos until asked for all', async () => {
            const many = (count) => Array.from({ length: count }, (_, index) => ({ ecosystem: 'npm', name: `pkg-${index}`, version: '*', scope: 'prod', manifest: 'package.json', tree: null }));
            mock({ repos_read: 12, repos: Array.from({ length: 12 }, (_, index) => ({ repo: `me/r${String(index).padStart(2, '0')}`, packages: many(index === 0 ? 11 : 1), together: null })) });
            render(<DependenciesPage />);
            const table = within(await screen.findByRole('table', { name: 'Unused dependencies' }));

            expect(table.getByText('me/r00').closest('tr')).toHaveTextContent('pkg-7 and 3 more');
            expect(table.queryByText('me/r10')).not.toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', { name: 'Show all 12 repos' }));
            expect(table.getByText('me/r11')).toBeInTheDocument();
        });

        it('stays out of the way with nothing to list, when the request fails, and before any import was read', async () => {
            mock({ repos_read: 3, repos: [] });
            const { unmount } = render(<DependenciesPage />);
            await waitFor(() => expect(api.apiFetch).toHaveBeenCalledWith('/api/dependencies/unused'));
            expect(screen.queryByText('Declared, never imported')).not.toBeInTheDocument();
            unmount();

            api.apiFetch.mockImplementation((path) => (path === '/api/dependencies/unused' ? respond({ error: 'x' }, false) : respond(withImports)));
            render(<DependenciesPage />).unmount();

            vi.clearAllMocks();
            mock(unused, payload);
            render(<DependenciesPage />);
            await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());
            expect(api.apiFetch).not.toHaveBeenCalledWith('/api/dependencies/unused');
        });
    });

    describe('what a dependency brings along', () => {
        const [react, vitest, fastapi] = payload.packages;
        const withTrees = {
            ...payload,
            packages: [
                {
                    ...react, tree: { exclusive: 14, repos: 2 },
                    usages: [{ ...react.usages[0], tree: { brings: 4, exclusive: 2 } }, { ...react.usages[1], tree: { brings: 30, exclusive: 12 } }],
                },
                { ...vitest, tree: null, usages: vitest.usages.map(u => ({ ...u, tree: null })) },
                { ...fastapi, tree: null },
            ],
        };
        const simulation = (overrides = {}) => ({
            repo: 'me/a', available: true, packages: [{ name: 'react', status: 'direct' }], tree: 7, remaining: 5,
            removed: [{ ecosystem: 'npm', name: 'react', version: '17.0.2' }, { ecosystem: 'npm', name: 'scheduler', version: '0.20.2' }],
            vulnerabilities: [], truncated: false, ...overrides,
        });
        const mock = (removal = () => respond(simulation())) => api.apiFetch.mockImplementation((path) => (
            path.startsWith('/api/dependencies/removal') ? removal(path) : respond(withTrees)
        ));
        const open = async () => {
            render(<DependenciesPage />);
            await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());
            fireEvent.click(screen.getByText('react'));
        };

        it('shows what removing a package everywhere would take off, and what it brings into each repo', async () => {
            mock();
            await open();

            expect(screen.getByRole('columnheader', { name: 'Would remove' })).toBeInTheDocument();
            expect(screen.getByText('14')).toHaveAttribute('title', expect.stringContaining('added up over 2 repos'));
            expect(screen.getByText('brings 4 · 2 only through it')).toBeInTheDocument();
            expect(screen.getByText('brings 30 · 12 only through it')).toBeInTheDocument();
            // Nothing was asked for yet: the simulation runs when it is opened.
            expect(api.apiFetch).toHaveBeenCalledTimes(1);
        });

        it('simulates the removal in one repo when asked to, and lists what would leave', async () => {
            mock(() => respond(simulation({ vulnerabilities: [{ id: 'GHSA-x', ecosystem: 'npm', name: 'scheduler', version: '0.20.2', severity: 'high' }] })));
            await open();
            fireEvent.click(screen.getAllByRole('button', { name: 'Simulate removal' })[0]);

            const status = (await screen.findByText(/Removing it would take/)).closest('[role="status"]');
            expect(api.apiFetch).toHaveBeenCalledWith('/api/dependencies/removal?repo=me%2Fa&package=npm%3Areact');
            expect(status).toHaveTextContent('Removing it would take 2 packages of 7 off the tree of me/a, and 1 known vulnerability with them:');
            expect(status).toHaveTextContent('react 17.0.2, scheduler 0.20.2');

            fireEvent.click(screen.getByRole('button', { name: 'Hide removal' }));
            expect(screen.queryByRole('status')).not.toBeInTheDocument();
        });

        it('says so when nothing would leave, when the tree is not known, and when the request fails', async () => {
            const answers = [
                respond(simulation({ removed: [], remaining: 7 })),
                respond(simulation({ available: false, removed: [], tree: 0, remaining: 0 })),
                respond({ error: 'repo is required' }, false),
            ];
            mock(() => answers.shift());
            await open();

            fireEvent.click(screen.getAllByRole('button', { name: 'Simulate removal' })[0]);
            expect(await screen.findByText(/another of its dependencies requires react too/)).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', { name: 'Hide removal' }));

            fireEvent.click(screen.getAllByRole('button', { name: 'Simulate removal' })[0]);
            expect(await screen.findByText(/do not record what requires what/)).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', { name: 'Hide removal' }));

            fireEvent.click(screen.getAllByRole('button', { name: 'Simulate removal' })[0]);
            expect(await screen.findByRole('alert')).toHaveTextContent('repo is required');
        });

        it('sums up a long list of packages', async () => {
            const removed = Array.from({ length: 45 }, (_, i) => ({ ecosystem: 'npm', name: `pkg-${i}`, version: '1.0.0' }));
            mock(() => respond(simulation({ removed, tree: 60, remaining: 15 })));
            await open();
            fireEvent.click(screen.getAllByRole('button', { name: 'Simulate removal' })[0]);

            const status = (await screen.findByText(/Removing it would take/)).closest('[role="status"]');
            expect(status).toHaveTextContent('45 packages of 60');
            expect(status).toHaveTextContent('pkg-39 1.0.0 and 5 more');
        });

        it('says a tree too large to be kept whole cannot be simulated on', async () => {
            mock(() => respond(simulation({ available: false, truncated: true, removed: [], tree: 0, remaining: 0 })));
            await open();
            fireEvent.click(screen.getAllByRole('button', { name: 'Simulate removal' })[0]);

            expect(await screen.findByText(/pins more packages than a tree is kept for/)).toBeInTheDocument();
        });

        it('has no column for it while no lockfile records a tree', async () => {
            render(<DependenciesPage />);
            await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());
            expect(screen.queryByRole('columnheader', { name: 'Would remove' })).not.toBeInTheDocument();
        });
    });

    it('tells apart what only tests import, tooling nobody imports and what nothing imports', async () => {
        const [react, fastapi, vitest] = payload.packages;
        api.apiFetch.mockReturnValue(respond({
            ...payload,
            packages: [
                {
                    ...react, imports: { files: 40, sites: 55, test_files: 0, kind: 'code', repos_read: 2, unused_repos: 1 },
                    usages: [
                        { ...react.usages[0], imports: { files: 40, sites: 55, test_files: 0, kind: 'code' } },
                        { ...react.usages[0], repo: 'acme/stale', imports: { files: 0, sites: 0, test_files: 0, kind: 'none' } },
                    ],
                },
                { ...fastapi, imports: { files: 0, sites: 0, test_files: 9, kind: 'tests', repos_read: 1, unused_repos: 0 } },
                { ...vitest, imports: { files: 0, sites: 0, test_files: 0, kind: 'tool', repos_read: 1, unused_repos: 0 } },
                { ...vitest, name: 'left-pad', imports: { files: 0, sites: 0, test_files: 0, kind: 'none', repos_read: 1, unused_repos: 1 } },
            ],
        }));
        render(<DependenciesPage />);
        await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());

        expect(screen.getByText('tests only')).toHaveAttribute('title', 'Imported in 9 files of tests, and nowhere else · read in 1 repo');
        expect(screen.getByText('tooling').title).toMatch(/as expected/);
        expect(screen.getByText('none found').title).toMatch(/may be a leftover/);
        expect(screen.getByText('unused in 1')).toHaveAttribute('title', 'Declared and imported nowhere in 1 repo');

        fireEvent.click(screen.getByText('react'));
        expect(screen.getByText('imported in 40 files')).toBeInTheDocument();
        expect(screen.getByText('no imports found')).toBeInTheDocument();

        // Neither filter is after tests or tooling.
        fireEvent.click(screen.getByLabelText('Not imported in some repo'));
        expect(screen.getByText('react')).toBeInTheDocument();
        expect(screen.getByText('left-pad')).toBeInTheDocument();
        expect(screen.queryByText('fastapi')).not.toBeInTheDocument();
        expect(screen.queryByText('vitest')).not.toBeInTheDocument();

        fireEvent.click(screen.getByLabelText('Not imported in some repo'));
        fireEvent.click(screen.getByLabelText('Imported in 2 files or fewer'));
        expect(screen.queryByText('react')).not.toBeInTheDocument();
        expect(screen.getByText('left-pad')).toBeInTheDocument();
        expect(screen.queryByText('fastapi')).not.toBeInTheDocument();
        expect(screen.queryByText('vitest')).not.toBeInTheDocument();
    });

    it('offers no import filter while no repo had its files read', async () => {
        render(<DependenciesPage />);
        await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());
        expect(screen.queryByLabelText('Imported in 2 files or fewer')).not.toBeInTheDocument();
    });

    it('shows the latest version, how far behind the repos are and deprecations', async () => {
        api.apiFetch.mockReturnValue(respond({
            ...payload,
            latest_versions: { enabled: true, repos_checked: 2 },
            packages: [
                {
                    ...payload.packages[0], latest: { latest: '19.1.0', major: '19', published_at: '2026-06-01T00:00:00.000Z', deprecated: null },
                    usages: [{ ...payload.packages[0].usages[0], behind: 2 }, { ...payload.packages[0].usages[1], behind: 1 }],
                },
                { ...payload.packages[1], latest: { latest: '1.6.1', major: '1', published_at: null, deprecated: 'Moved to another name' }, usages: payload.packages[1].usages.map(u => ({ ...u, behind: 0 })) },
                { ...payload.packages[2], latest: { latest: '0.110.3', major: '0.110', published_at: null, deprecated: null }, usages: payload.packages[2].usages.map(u => ({ ...u, behind: 0 })) },
            ],
        }));
        render(<DependenciesPage />);
        await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument());

        expect(screen.getByText('19.1.0')).toHaveAttribute('title', 'Last release seen 2026-06-01');
        expect(screen.getByText('2 behind')).toBeInTheDocument();
        expect(screen.getByText('deprecated')).toHaveAttribute('title', 'Moved to another name');
        expect(screen.queryByText(/Latest versions are/)).not.toBeInTheDocument();

        fireEvent.click(screen.getByText('react'));
        expect(screen.getByText('2 majors behind')).toBeInTheDocument();
        expect(screen.getByText('1 major behind')).toBeInTheDocument();

        fireEvent.click(screen.getByLabelText('Behind or deprecated'));
        expect(screen.queryByText('fastapi')).not.toBeInTheDocument();
        expect(screen.getByText('vitest')).toBeInTheDocument();
    });

    it('says how to turn latest versions on, or that they are coming', async () => {
        api.apiFetch.mockReturnValue(respond({ ...payload, latest_versions: { enabled: false, repos_checked: 0 } }));
        const { unmount } = render(<DependenciesPage />);
        await waitFor(() => expect(screen.getByText(/Latest versions are off/)).toBeInTheDocument());
        expect(screen.queryByLabelText('Behind or deprecated')).not.toBeInTheDocument();
        unmount();

        api.apiFetch.mockReturnValue(respond({ ...payload, latest_versions: { enabled: true, repos_checked: 0 } }));
        render(<DependenciesPage />);
        await waitFor(() => expect(screen.getByText(/They appear after the next sync/)).toBeInTheDocument());
    });
});
