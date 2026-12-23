import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Package, GitFork, AlertTriangle, ChevronDown, ChevronRight, Lock, Loader2, Search, ShieldAlert } from 'lucide-react';
import { Input } from '../components/atoms/Input';
import { DashboardLayout } from '../components/templates/DashboardLayout';
import { Card } from '../components/atoms/Card';
import { Text } from '../components/atoms/Text';
import { Button } from '../components/atoms/Button';
import { Select } from '../components/atoms/Select';
import { Checkbox } from '../components/atoms/Checkbox';
import { RepoLink } from '../components/atoms/RepoLink';
import { SearchInput } from '../components/molecules/SearchInput';
import { ErrorState } from '../components/molecules/ErrorState';
import { useRepoScope } from '../hooks/useRepoScope';
import { apiFetch } from '../lib/api';
import { fuzzyFilter } from '../lib/fuzzy';
import { groupRuntimes, runsOf } from '../lib/runtimes';
import { cn } from '../lib/utils';

/**
 * Reads a dependencies endpoint: about every repo when `repos` is undefined,
 * or about the repos of the current filter (in the body, because the list can be long).
 */
function readDependencies(path, repos, body = {}) {
    if (!repos) {
        const query = new URLSearchParams(body).toString();
        return apiFetch(`/api/dependencies${path}${query ? `?${query}` : ''}`);
    }
    return apiFetch(`/api/dependencies${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, repos }),
    });
}

const MAX_ROWS = 200;
/** Files importing a package, across repos, up to which it counts as rarely imported. */
const RARELY_IMPORTED = 2;

function Stat({ icon: Icon, label, value, tone = 'text-blue-600 bg-blue-100' }) {
    return (
        <Card className="p-4">
            <div className="flex items-center gap-3">
                <div className={cn('p-2 rounded-lg', tone)}><Icon size={20} /></div>
                <div>
                    <Text variant="muted" className="text-xs">{label}</Text>
                    <Text variant="h3">{value}</Text>
                </div>
            </div>
        </Card>
    );
}

const repoCount = (count) => `${count} repo${count === 1 ? '' : 's'}`;

function RuntimeReleaseRow({ group, open, onToggle }) {
    return (
        <>
            <tr className="hover:bg-gray-50/50 cursor-pointer" onClick={onToggle}>
                <td className="py-2 pl-6 pr-4">
                    <button type="button" className="flex items-center gap-2 rounded text-left text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500" aria-expanded={open}>
                        {open ? <ChevronDown size={14} className="text-gray-400" /> : <ChevronRight size={14} className="text-gray-400" />}
                        {group.supports
                            ? <span className="font-mono text-xs" title={group.ran ? 'What these repos run: read from a version file, a Dockerfile or a workflow' : group.open ? `${group.release} or newer: a minimum, not what runs` : group.supports !== group.release ? 'A range of supported releases, not what runs' : undefined}>{group.supports}</span>
                            : <span className="text-gray-600">Version not read</span>}
                    </button>
                </td>
                <td className="px-4 py-2 text-right tabular-nums text-gray-700">{group.declarations.length}</td>
                <td className="px-4 py-2">
                    <span className="flex flex-wrap items-center gap-2">
                        {group.eolDate ? (
                            <span className={cn(
                                'inline-flex rounded border px-1.5 py-0.5 text-xs font-medium',
                                group.eol ? 'bg-red-50 text-red-700 border-red-200' : 'bg-green-50 text-green-700 border-green-200'
                            )}>
                                {group.eol ? 'EOL since' : 'Supported until'} {group.eolDate}
                            </span>
                        ) : group.open
                            ? <span className="text-gray-500" title="The declaration is a minimum: which release runs is not known from it">no upper limit</span>
                            : <span className="text-gray-500">unknown</span>}
                        {group.minEol && !group.eol && (
                            <span className="inline-flex rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-700" title={group.ran
                                ? `${group.release} reached its end of life and still runs somewhere, next to a newer release.`
                                : `Still allowed, though ${group.release} reached its end of life. Whether a repo runs it is not known from the declaration.`}>
                                {group.ran ? 'also runs' : 'allows'} {group.release}, EOL since {group.minEolDate}
                            </span>
                        )}
                    </span>
                </td>
            </tr>
            {open && (
                <tr className="bg-gray-50/60">
                    <td colSpan={3} className="py-2 pl-12 pr-4">
                        <ul className="space-y-1">
                            {group.declarations.map(rt => (
                                <li key={rt.repo} className="flex flex-wrap items-baseline gap-x-3 text-xs">
                                    <span className="inline-flex items-center gap-1 self-center text-gray-900">{rt.repo}<RepoLink fullName={rt.repo} /></span>
                                    {runsOf(rt).length > 0 ? (
                                        <>
                                            <span className="text-gray-600">runs <span className="font-mono text-gray-700">{runsOf(rt).join(', ')}</span></span>
                                            <span className="font-mono text-gray-500">{(rt.runsIn || []).join(', ')}</span>
                                            {rt.role !== 'runs' && (
                                                <span className="text-gray-600">supports <span className="font-mono text-gray-700">{rt.version}</span> <span className="font-mono text-gray-500">{rt.source}</span></span>
                                            )}
                                        </>
                                    ) : (
                                        <>
                                            <span className="font-mono text-gray-700">{rt.version}</span>
                                            {rt.source && <span className="font-mono text-gray-500">{rt.source}</span>}
                                        </>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </td>
                </tr>
            )}
        </>
    );
}

/** Runtimes by name and release, each release opening to the repos that run or declare it. */
function RuntimeTable({ runtimes }) {
    const groups = useMemo(() => groupRuntimes(runtimes), [runtimes]);
    const [open, setOpen] = useState(new Set());
    if (runtimes.length === 0) return null;

    const toggle = (key) => setOpen(prev => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key); else next.add(key);
        return next;
    });

    return (
        <Card className="overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100">
                <h3 className="text-sm font-semibold text-gray-900">Runtimes</h3>
                <Text variant="muted" className="text-xs">What each repo runs where it says so (a version file, a Dockerfile, its workflows); otherwise what package.json engines, pyproject.toml, composer.json or go.mod allow</Text>
            </div>
            <table className="w-full text-sm" aria-label="Runtimes">
                <thead className="bg-gray-50 text-xs uppercase tracking-wider text-gray-500">
                    <tr>
                        <th scope="col" className="w-56 px-4 py-2 text-left font-semibold">Version</th>
                        <th scope="col" className="w-24 px-4 py-2 text-right font-semibold">Repos</th>
                        <th scope="col" className="px-4 py-2 text-left font-semibold">End of life</th>
                    </tr>
                </thead>
                {groups.map(runtime => (
                    <tbody key={runtime.name} className="divide-y divide-gray-100 border-t border-gray-100">
                        <tr>
                            <th scope="rowgroup" colSpan={3} className="px-4 pb-1.5 pt-3 text-left text-sm font-semibold text-gray-900">
                                {runtime.name}
                                <span className="ml-2 text-xs font-normal text-gray-600">
                                    {repoCount(runtime.repos)}
                                    {runtime.eolRepos > 0 && <span className="text-red-700"> · {runtime.eolRepos} past end of life</span>}
                                </span>
                            </th>
                        </tr>
                        {runtime.releases.map(group => {
                            // What it runs or allows is what tells the groups of a runtime apart: several can start at one release.
                            const key = `${runtime.name}:${group.supports}`;
                            return <RuntimeReleaseRow key={key} group={group} open={open.has(key)} onToggle={() => toggle(key)} />;
                        })}
                    </tbody>
                ))}
            </table>
        </Card>
    );
}

/** Looks for a package in every repo's lockfiles: the direct dependencies and everything they bring along. */
function PackageFinder({ repos }) {
    const [name, setName] = useState('');
    const [result, setResult] = useState(null);
    const [error, setError] = useState('');
    const [searching, setSearching] = useState(false);
    // An answer about other repos is no answer for these.
    useEffect(() => { setResult(null); setError(''); }, [repos]);

    const find = async (event) => {
        event.preventDefault();
        if (name.trim().length < 2) return;
        setSearching(true);
        setError('');
        try {
            const res = await readDependencies('/locate', repos, { name: name.trim() });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
            setResult(body);
        } catch (err) {
            setResult(null);
            setError(err.message);
        } finally {
            setSearching(false);
        }
    };

    return (
        <Card className="overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100">
                <h3 className="text-sm font-semibold text-gray-900">Find a package anywhere</h3>
                <Text variant="muted" className="text-xs">In every repo&apos;s lockfile, including packages that only come along with others. For when one turns out to be vulnerable.</Text>
            </div>
            <form onSubmit={find} className="flex flex-wrap items-center gap-3 px-4 py-3" role="search" aria-label="Find a package">
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="lodash, urllib3, golang.org/x/crypto..." aria-label="Package name" className="w-80 max-w-full" maxLength={200} />
                <Button type="submit" variant="outline" disabled={searching || name.trim().length < 2} className="gap-2">
                    {searching ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
                    Find
                </Button>
            </form>
            {error && <p role="alert" className="px-4 pb-3 text-sm text-red-600">{error}</p>}
            {result && (result.locations.length === 0 ? (
                <p className="px-4 pb-4 text-sm text-gray-500" role="status">“{result.query}” is not in any lockfile.</p>
            ) : (
                <>
                    <p className="px-4 pb-2 text-xs text-gray-500" role="status">
                        {result.exact ? `“${result.query}” is in ${result.repos} repo${result.repos === 1 ? '' : 's'}.` : `No package is called exactly “${result.query}”. Names that contain it:`}
                    </p>
                    <table className="w-full text-sm">
                        <thead className="bg-gray-50 text-xs uppercase tracking-wider text-gray-500">
                            <tr>
                                <th className="px-4 py-2 text-left font-semibold">Repo</th>
                                <th className="px-4 py-2 text-left font-semibold">Package</th>
                                <th className="px-4 py-2 text-left font-semibold">Pinned versions</th>
                                <th className="px-4 py-2 text-left font-semibold">How</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                            {result.locations.map((location) => (
                                <tr key={`${location.repo}:${location.ecosystem}:${location.name}`}>
                                    <td className="px-4 py-2 text-gray-900"><span className="inline-flex items-center gap-1">{location.repo}<RepoLink fullName={location.repo} /></span></td>
                                    <td className="px-4 py-2 text-gray-700">{location.name} <span className="text-gray-400">· {location.ecosystem}</span></td>
                                    <td className="px-4 py-2 font-mono text-xs text-gray-700">{location.versions.join(', ')}</td>
                                    <td className="px-4 py-2 text-xs">
                                        {location.direct
                                            ? <span className="text-gray-700">declared</span>
                                            : <span className="text-gray-500">transitive</span>}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </>
            ))}
        </Card>
    );
}

const SEVERITY_TONES = {
    critical: 'bg-red-100 text-red-800', high: 'bg-orange-100 text-orange-800', moderate: 'bg-amber-100 text-amber-800',
    low: 'bg-gray-100 text-gray-700', unknown: 'bg-gray-100 text-gray-500',
};
const SEVERITIES = ['critical', 'high', 'moderate', 'low', 'unknown'];

/** Known vulnerabilities of the versions pinned in lockfiles, across repos. Loads on its own. */
function Vulnerabilities({ repos }) {
    const [data, setData] = useState(null);
    const [severity, setSeverity] = useState('all');
    const [showAll, setShowAll] = useState(false);

    useEffect(() => {
        let active = true;
        readDependencies('/vulnerabilities', repos)
            .then((res) => (res.ok ? res.json() : null))
            .then((body) => { if (active && typeof body?.enabled === 'boolean') setData(body); })
            .catch(() => {});
        return () => { active = false; };
    }, [repos]);

    if (!data) return null;
    const items = data.items ?? [];
    const header = (
        <div className="px-4 py-3 border-b border-gray-100">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900"><ShieldAlert size={15} className="text-gray-400" />Known vulnerabilities</h3>
            <Text variant="muted" className="text-xs">The versions pinned in lockfiles, looked up in the OSV database at each sync</Text>
        </div>
    );

    if (data.repos_checked === 0) {
        return (
            <Card className="overflow-hidden">
                {header}
                <p className="px-4 py-4 text-sm text-gray-600">
                    {data.enabled
                        ? 'Turned on in the policy. Results appear after the next sync.'
                        : <>Off. Add <code className="rounded bg-gray-100 px-1 font-mono text-xs">signals: {'{'} known_vulnerabilities: true {'}'}</code> to the policy to look them up: package names and versions are sent to api.osv.dev, never the name of a repo.</>}
                </p>
            </Card>
        );
    }

    const shown = items.filter((item) => severity === 'all' || item.severity === severity);
    const visible = showAll ? shown : shown.slice(0, 15);
    return (
        <Card className="overflow-hidden">
            {header}
            <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 px-4 py-2 text-xs">
                <span className="text-gray-600">
                    {items.length === 0 ? 'None found' : `${items.length} in ${data.repos_affected} of ${data.repos_checked} repos`}
                    {' · '}{(data.packages_checked ?? 0).toLocaleString('en-US')} pinned versions checked
                </span>
                {items.length > 0 && (
                    <span className="ml-auto flex flex-wrap gap-1" role="group" aria-label="Severity">
                        {['all', ...SEVERITIES.filter((name) => data.bySeverity?.[name] > 0)].map((name) => (
                            <button key={name} type="button" onClick={() => { setSeverity(name); setShowAll(false); }} aria-pressed={severity === name}
                                className={cn('rounded-full px-2 py-0.5 font-medium', severity === name ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200')}>
                                {name === 'all' ? 'All' : `${name} ${data.bySeverity[name]}`}
                            </button>
                        ))}
                    </span>
                )}
            </div>
            {items.length > 0 && (
                <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead className="bg-gray-50 text-xs uppercase tracking-wider text-gray-500">
                            <tr>
                                <th className="px-4 py-2 text-left font-semibold">Severity</th>
                                <th className="px-4 py-2 text-left font-semibold">Package</th>
                                <th className="px-4 py-2 text-left font-semibold">Advisory</th>
                                <th className="px-4 py-2 text-left font-semibold">Fixed in</th>
                                <th className="px-4 py-2 text-left font-semibold">Repos</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                            {visible.map((item) => (
                                <tr key={`${item.ecosystem}:${item.name}:${item.version}:${item.id}`} className="align-top">
                                    <td className="px-4 py-2"><span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', SEVERITY_TONES[item.severity] || SEVERITY_TONES.unknown)}>{item.severity}</span></td>
                                    <td className="px-4 py-2 font-mono text-xs text-gray-900">{item.name} <span className="text-gray-500">{item.version}</span></td>
                                    <td className="px-4 py-2 text-xs text-gray-700">
                                        <a href={item.url} target="_blank" rel="noopener noreferrer" className="font-mono text-blue-600 hover:underline">{item.aliases?.[0] || item.id}</a>
                                        <span className="block text-gray-600">{item.summary}</span>
                                    </td>
                                    <td className="px-4 py-2 font-mono text-xs text-gray-700">{item.fixed || <span className="font-sans italic text-gray-400">no fix known</span>}</td>
                                    <td className="px-4 py-2 text-xs text-gray-700">
                                        <div className="flex flex-wrap gap-x-1.5">
                                            {item.repos.map((repo, i) => (
                                                <span key={repo} className="inline-flex items-center gap-0.5">{repo}<RepoLink fullName={repo} />{i < item.repos.length - 1 && ','}</span>
                                            ))}
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {shown.length > visible.length && (
                <button type="button" onClick={() => setShowAll(true)} className="w-full border-t border-gray-100 px-4 py-2 text-xs font-medium text-blue-600 hover:bg-gray-50">
                    Show all {shown.length}
                </button>
            )}
            {data.truncated?.length > 0 && (
                <p className="border-t border-gray-100 px-4 py-2 text-xs text-amber-700">Too many findings to list in full for: {data.truncated.join(', ')}.</p>
            )}
        </Card>
    );
}

/** Major versions behind the latest, in the repo that declares the oldest. */
const behindOf = (pkg) => Math.max(0, ...pkg.usages.map(u => u.behind ?? 0));

const files = (count) => `${count} file${count === 1 ? '' : 's'}`;
const repos = (count) => `${count} repo${count === 1 ? '' : 's'}`;

/** What the imports found say: the product imports it, only tests do, it is tooling nobody imports, or nothing does. */
const importKind = (imports) => imports.kind ?? (imports.files > 0 ? 'code' : imports.test_files > 0 ? 'tests' : 'none');

const NOT_IMPORTED = {
    tool: 'No imports found, as expected of a command, a plugin, types, a driver, a package another one loads or a development-only dependency',
    none: 'Declared, and imported nowhere in the files read: it may be a leftover, or loaded in a way imports do not show',
};

/** "12 files", with what is behind the number on hover. */
function importsTitle(imports) {
    const kind = importKind(imports);
    if (kind === 'tool' || kind === 'none') return NOT_IMPORTED[kind];
    const parts = kind === 'tests'
        ? [`Imported in ${files(imports.test_files)} of tests, and nowhere else`]
        : [`${imports.sites} import statement${imports.sites === 1 ? '' : 's'}`];
    if (kind === 'code' && imports.test_files > 0) parts.push(`${files(imports.test_files)} more in tests`);
    if (imports.repos_read) parts.push(`read in ${repos(imports.repos_read)}`);
    return parts.join(' · ');
}

/** The cell of the packages table: how much the repos import it, or why finding nothing is or is not a surprise. */
function ImportsCell({ imports }) {
    const kind = importKind(imports);
    return (
        <span className="inline-flex flex-wrap items-center justify-end gap-1">
            <span title={importsTitle(imports)} className={kind === 'none' ? 'text-amber-700' : kind === 'code' ? undefined : 'text-gray-500'}>
                {{ code: files(imports.files), tests: 'tests only', tool: 'tooling', none: 'none found' }[kind]}
            </span>
            {kind !== 'none' && imports.unused_repos > 0 && (
                <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-700" title={`Declared and imported nowhere in ${repos(imports.unused_repos)}`}>
                    unused in {imports.unused_repos}
                </span>
            )}
        </span>
    );
}

const USAGE_IMPORTS = {
    code: (imports) => `imported in ${files(imports.files)}`,
    tests: (imports) => `imported only in tests (${files(imports.test_files)})`,
    tool: () => 'not imported (tooling)',
    none: () => 'no imports found',
};

const packageCount = (count) => `${count} package${count === 1 ? '' : 's'}`;

/** How many of the removed packages are listed before the rest is summed up. */
const MAX_REMOVED_SHOWN = 40;
/** As many as the API simulates in one request. */
const MAX_REMOVED_AT_ONCE = 50;

/**
 * What would leave a repo's dependency tree without some of its dependencies
 * (`packages`, each with its ecosystem: a repo may have one name in two).
 * Asked for when opened: the tree is read from the lockfiles of the last sync.
 */
function RemovalPreview({ repo, packages }) {
    const [state, setState] = useState({ loading: true });
    // The packages as one value: the list is a new array on every render.
    const query = packages.slice(0, MAX_REMOVED_AT_ONCE).map(pkg => `package=${encodeURIComponent(`${pkg.ecosystem}:${pkg.name}`)}`).join('&');
    const several = packages.length > 1;

    useEffect(() => {
        let active = true;
        apiFetch(`/api/dependencies/removal?repo=${encodeURIComponent(repo)}&${query}`)
            .then(async (res) => {
                const body = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
                if (active) setState({ result: body });
            })
            .catch((err) => { if (active) setState({ error: err.message }); });
        return () => { active = false; };
    }, [repo, query]);

    if (state.loading) return <p className="basis-full text-gray-500" role="status">Working out what would leave…</p>;
    if (state.error) return <p className="basis-full text-red-600" role="alert">{state.error}</p>;
    const { result } = state;
    if (!result.available) {
        return (
            <p className="basis-full text-gray-500" role="status">
                {result.truncated
                    ? `${repo} pins more packages than a tree is kept for: a removal cannot be simulated on it.`
                    : `The lockfiles of ${repo} do not record what requires what, as of the last sync.`}
            </p>
        );
    }
    if (result.removed.length === 0) {
        return (
            <p className="basis-full text-gray-600" role="status">
                Nothing would leave the tree of {repo}: {several ? 'its lockfiles do not pin them, or other dependencies require them too.' : `another of its dependencies requires ${packages[0].name} too.`}
            </p>
        );
    }
    const shown = result.removed.slice(0, MAX_REMOVED_SHOWN);
    return (
        <div className="basis-full rounded border border-gray-200 bg-white px-3 py-2 text-gray-700" role="status">
            <p>
                Removing {several ? 'them' : 'it'} would take {packageCount(result.removed.length)} of {result.tree} off the tree of {repo}
                {result.vulnerabilities.length > 0 && (
                    <span className="text-amber-700">, and {result.vulnerabilities.length} known {result.vulnerabilities.length === 1 ? 'vulnerability' : 'vulnerabilities'} with {result.removed.length === 1 ? 'it' : 'them'}</span>
                )}
                {packages.length > MAX_REMOVED_AT_ONCE && <span className="text-gray-500"> (worked out for the first {MAX_REMOVED_AT_ONCE} of the {packages.length})</span>}:
            </p>
            <p className="mt-1 font-mono text-gray-600">
                {shown.map(pkg => `${pkg.name} ${pkg.version}`).join(', ')}
                {result.removed.length > shown.length && ` and ${result.removed.length - shown.length} more`}
            </p>
        </div>
    );
}

/** What a dependency adds to a repo's tree, and a way to see what removing it would take off. */
function UsageTree({ usage, ecosystem, name }) {
    const [open, setOpen] = useState(false);
    const { brings, exclusive } = usage.tree;
    return (
        <>
            <span className="text-gray-500" title="Packages it brings into the lockfile, itself included, and how many of them nothing else the repo depends on requires">
                brings {brings} · {exclusive} only through it
            </span>
            <button
                type="button"
                className="rounded text-blue-600 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
            >
                {open ? 'Hide removal' : 'Simulate removal'}
            </button>
            {open && <RemovalPreview repo={usage.repo} packages={[{ ecosystem, name }]} />}
        </>
    );
}

/** Few files of the product import it, or none does: tests and tooling are not what the filter is after. */
const MAX_UNUSED_NAMED = 8;

/**
 * Per repo, what it declares and none of its source files imports, tooling
 * aside: where to look for leftovers, with what going without all of them
 * would take off the repo's tree.
 */
function UnusedDependencies({ repos: scope }) {
    const [data, setData] = useState(null);
    const [open, setOpen] = useState(new Set());
    const [showAll, setShowAll] = useState(false);

    useEffect(() => {
        let active = true;
        readDependencies('/unused', scope)
            .then((res) => (res.ok ? res.json() : null))
            .then((body) => { if (active && Array.isArray(body?.repos)) setData(body); })
            .catch(() => {});
        return () => { active = false; };
    }, [scope]);

    if (!data || data.repos.length === 0) return null;
    const toggle = (repo) => setOpen(prev => {
        const next = new Set(prev);
        if (next.has(repo)) next.delete(repo); else next.add(repo);
        return next;
    });
    const visible = showAll ? data.repos : data.repos.slice(0, 10);
    const total = data.repos.reduce((sum, entry) => sum + entry.packages.length, 0);

    return (
        <Card className="overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100">
                <h3 className="text-sm font-semibold text-gray-900">Declared, never imported</h3>
                <Text variant="muted" className="text-xs">
                    {packageCount(total)} across {repos(data.repos.length)} that no source file of the repo imports, tooling aside.
                    A package used from a config file or the command line is not seen: check before removing.
                </Text>
            </div>
            <table className="w-full text-sm" aria-label="Unused dependencies">
                <thead className="bg-gray-50 text-xs uppercase tracking-wider text-gray-500">
                    <tr>
                        <th scope="col" className="px-4 py-2 text-left font-semibold">Repo</th>
                        <th scope="col" className="px-4 py-2 text-left font-semibold">Not imported</th>
                        <th scope="col" className="w-96 px-4 py-2 text-left font-semibold" title="What removing all of them at once would take off the repo's dependency tree, from its lockfiles">Removing them all</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                    {visible.map(({ repo, packages, together }) => {
                        const names = packages.map(pkg => pkg.name);
                        return (
                            <React.Fragment key={repo}>
                                <tr className="align-top">
                                    <td className="px-4 py-2 text-gray-900"><span className="inline-flex items-center gap-1">{repo}<RepoLink fullName={repo} /></span></td>
                                    <td className="px-4 py-2 font-mono text-xs text-gray-700">
                                        {names.slice(0, MAX_UNUSED_NAMED).join(', ')}
                                        {names.length > MAX_UNUSED_NAMED && <span className="font-sans text-gray-500"> and {names.length - MAX_UNUSED_NAMED} more</span>}
                                    </td>
                                    <td className="px-4 py-2 text-xs text-gray-700">
                                        {together ? (
                                            <span className="flex flex-wrap items-baseline gap-x-3">
                                                <span>
                                                    takes {packageCount(together.removed)} of {together.tree}
                                                    {together.vulnerabilities > 0 && <span className="text-amber-700"> · {together.vulnerabilities} known {together.vulnerabilities === 1 ? 'vulnerability' : 'vulnerabilities'}</span>}
                                                </span>
                                                {together.removed > 0 && (
                                                    <button
                                                        type="button"
                                                        className="rounded text-blue-600 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
                                                        aria-expanded={open.has(repo)}
                                                        aria-label={`${open.has(repo) ? 'Hide' : 'Show'} what would leave ${repo}`}
                                                        onClick={() => toggle(repo)}
                                                    >
                                                        {open.has(repo) ? 'Hide' : 'Show'}
                                                    </button>
                                                )}
                                            </span>
                                        ) : <span className="text-gray-500" title="The repo's lockfiles do not record what requires what">no tree</span>}
                                    </td>
                                </tr>
                                {open.has(repo) && (
                                    <tr className="bg-gray-50/60">
                                        <td colSpan={3} className="px-4 py-2 text-xs"><RemovalPreview repo={repo} packages={packages} /></td>
                                    </tr>
                                )}
                            </React.Fragment>
                        );
                    })}
                </tbody>
            </table>
            {data.repos.length > visible.length && (
                <div className="border-t border-gray-100 px-4 py-2">
                    <button type="button" className="rounded text-sm text-blue-600 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500" onClick={() => setShowAll(true)}>
                        Show all {data.repos.length} repos
                    </button>
                </div>
            )}
        </Card>
    );
}

const isRarelyImported = (imports) => {
    const kind = importKind(imports);
    return kind === 'none' || (kind === 'code' && imports.files <= RARELY_IMPORTED);
};

/** Some repo declares it and imports it nowhere, tooling aside. */
const isUnusedSomewhere = (imports) => (imports.unused_repos ?? (importKind(imports) === 'none' ? 1 : 0)) > 0;

function PackageRow({ pkg, open, onToggle, showTree }) {
    return (
        <>
            <tr className="hover:bg-gray-50/50 cursor-pointer" onClick={onToggle}>
                <td className="px-4 py-2">
                    <button type="button" className="flex items-center gap-2 text-left text-gray-900 font-medium" aria-expanded={open}>
                        {open ? <ChevronDown size={14} className="text-gray-400" /> : <ChevronRight size={14} className="text-gray-400" />}
                        {pkg.name}
                        {pkg.own && <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-xs font-medium text-blue-700">own</span>}
                    </button>
                </td>
                <td className="px-4 py-2 text-gray-500">{pkg.ecosystem}</td>
                <td className="px-4 py-2 text-right tabular-nums">{pkg.repo_count}</td>
                <td className="px-4 py-2">
                    <div className="flex flex-wrap items-center gap-1">
                        {pkg.majors.map(major => (
                            <span key={major} className="rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 font-mono text-xs text-gray-700">{major}</span>
                        ))}
                        {pkg.divergent && (
                            <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-700">divergent</span>
                        )}
                    </div>
                </td>
                <td className="px-4 py-2 text-right tabular-nums text-gray-700" title={pkg.resolved_versions?.join(', ') || 'No lockfile pins it'}>
                    {pkg.resolved_versions?.length > 0 ? pkg.resolved_versions.length : <span className="text-gray-400">-</span>}
                </td>
                <td className="px-4 py-2 text-right tabular-nums text-gray-700">
                    {pkg.imports
                        ? <ImportsCell imports={pkg.imports} />
                        : <span className="text-gray-400" title="Source files not read yet, imports are not read for this ecosystem, or what the package is imported as is not known">-</span>}
                </td>
                {showTree && (
                    <td className="px-4 py-2 text-right tabular-nums text-gray-700">
                        {pkg.tree
                            ? <span title={`Packages that would leave the lockfiles without it: itself and what only it brings, added up over ${repos(pkg.tree.repos)}`}>{pkg.tree.exclusive}</span>
                            : <span className="text-gray-400" title="No lockfile of the repos that declare it records what requires what">-</span>}
                    </td>
                )}
                <td className="px-4 py-2">
                    {pkg.latest ? (
                        <span className="flex flex-wrap items-center gap-1">
                            <span className="font-mono text-xs text-gray-700" title={pkg.latest.published_at ? `Last release seen ${pkg.latest.published_at.slice(0, 10)}` : undefined}>{pkg.latest.latest}</span>
                            {behindOf(pkg) > 0 && (
                                <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-700" title="Major versions behind, in the repo furthest behind">{behindOf(pkg)} behind</span>
                            )}
                            {pkg.latest.deprecated && (
                                <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-xs font-medium text-red-700" title={pkg.latest.deprecated}>deprecated</span>
                            )}
                        </span>
                    ) : <span className="text-gray-400">-</span>}
                </td>
            </tr>
            {open && (
                <tr className="bg-gray-50/60">
                    <td colSpan={showTree ? 8 : 7} className="px-10 py-2">
                        <ul className="space-y-1">
                            {pkg.usages.map(u => (
                                <li key={`${u.repo}:${u.manifest}:${u.scope}`} className="flex flex-wrap items-baseline gap-x-3 text-xs">
                                    <span className="inline-flex items-center gap-1 self-center text-gray-900">{u.repo}<RepoLink fullName={u.repo} /></span>
                                    <span className="font-mono text-gray-700">{u.version}</span>
                                    {u.resolved?.length > 0 && (
                                        <span className="font-mono text-gray-500" title="Version pinned in the lockfile">→ {u.resolved.join(', ')}</span>
                                    )}
                                    <span className="text-gray-400">{u.scope} · {u.manifest}</span>
                                    {u.behind > 0 && <span className="text-amber-700">{u.behind} major{u.behind === 1 ? '' : 's'} behind</span>}
                                    {u.imports && (
                                        <span className={importKind(u.imports) === 'none' ? 'text-amber-700' : 'text-gray-500'} title={importsTitle(u.imports)}>
                                            {USAGE_IMPORTS[importKind(u.imports)](u.imports)}
                                        </span>
                                    )}
                                    {u.tree && <UsageTree usage={u} ecosystem={pkg.ecosystem} name={pkg.name} />}
                                </li>
                            ))}
                        </ul>
                    </td>
                </tr>
            )}
        </>
    );
}

export function DependenciesPage() {
    const navigate = useNavigate();
    const [data, setData] = useState(null);
    const [error, setError] = useState(null);
    const [search, setSearch] = useState('');
    const [ecosystem, setEcosystem] = useState('all');
    const [sharedOnly, setSharedOnly] = useState(false);
    const [divergentOnly, setDivergentOnly] = useState(false);
    const [ownOnly, setOwnOnly] = useState(false);
    const [rarelyOnly, setRarelyOnly] = useState(false);
    const [unusedOnly, setUnusedOnly] = useState(false);
    const [behindOnly, setBehindOnly] = useState(false);
    const [openRows, setOpenRows] = useState(new Set());

    // Same repo filters as the dashboard: the inventory covers the repos they leave.
    const { reposLoading, repoFilter, sidebar, filterCount, scopeNote } = useRepoScope();
    const noRepos = repoFilter?.length === 0;
    const [reloadKey, setReloadKey] = useState(0);
    const load = () => setReloadKey((key) => key + 1);

    useEffect(() => {
        if (reposLoading) return undefined;
        if (noRepos) {
            setData(null);
            return undefined;
        }
        let active = true;
        setError(null);
        readDependencies('', repoFilter)
            .then(async (res) => {
                if (!res.ok) throw new Error('Failed to fetch dependencies');
                const body = await res.json();
                if (active) setData(body);
            })
            .catch((err) => { if (active) setError(err.message); });
        return () => { active = false; };
    }, [repoFilter, reposLoading, noRepos, reloadKey]);

    const packages = data?.packages || [];
    const runtimes = data?.runtimes || [];
    const ecosystems = useMemo(() => [...new Set(packages.map(p => p.ecosystem))].sort(), [packages]);
    const hasOwn = useMemo(() => packages.some(p => p.own), [packages]);
    const hasImports = useMemo(() => packages.some(p => p.imports), [packages]);
    const hasLatest = useMemo(() => packages.some(p => p.latest), [packages]);
    const hasTree = useMemo(() => packages.some(p => p.tree), [packages]);

    const filtered = useMemo(() => {
        const base = packages.filter(p =>
            (ecosystem === 'all' || p.ecosystem === ecosystem) &&
            (!sharedOnly || p.repo_count > 1) &&
            (!divergentOnly || p.divergent) &&
            (!ownOnly || p.own) &&
            (!rarelyOnly || (p.imports && isRarelyImported(p.imports))) &&
            (!unusedOnly || (p.imports && isUnusedSomewhere(p.imports))) &&
            (!behindOnly || (p.latest && (behindOf(p) > 0 || p.latest.deprecated)))
        );
        return fuzzyFilter(base, search, p => p.name);
    }, [packages, search, ecosystem, sharedOnly, divergentOnly, ownOnly, rarelyOnly, unusedOnly, behindOnly]);

    if (error) return <ErrorState variant="page" message={error} onRetry={load} />;

    const toggleRow = (key) => setOpenRows(prev => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key); else next.add(key);
        return next;
    });

    return (
        <DashboardLayout
            sidebar={sidebar}
            filterCount={filterCount}
            stats={
                <div className="space-y-4">
                    <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <Button variant="ghost" onClick={() => navigate('/')} className="gap-2">
                            <ArrowLeft size={16} />
                            Back
                        </Button>
                        <div className="min-w-48 flex-1">
                            <Text variant="h2">Dependencies</Text>
                            <Text variant="muted">
                                Direct dependencies and runtimes declared across your repos
                                {scopeNote && ` · ${scopeNote}`}
                            </Text>
                        </div>
                    </header>
                    <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                        <Stat icon={GitFork} label="Repos synced" value={data ? data.repos_synced : '-'} />
                        <Stat icon={Package} label="Packages" value={data ? packages.length : '-'} tone="text-indigo-600 bg-indigo-100" />
                        <Stat icon={Lock} label="Pinned in lockfiles" value={data ? (data.locked?.packages ?? 0).toLocaleString('en-US') : '-'} tone="text-teal-700 bg-teal-100" />
                        <Stat icon={AlertTriangle} label="Divergent majors" value={data ? packages.filter(p => p.divergent).length : '-'} tone="text-amber-600 bg-amber-100" />
                        <Stat icon={AlertTriangle} label="EOL runtimes" value={data ? runtimes.filter(r => r.eol).length : '-'} tone="text-red-600 bg-red-100" />
                    </div>
                </div>
            }
        >
            {noRepos ? (
                <Card className="p-8 text-center">
                    <h3 className="text-sm font-semibold text-gray-900">No repos match the current filter</h3>
                    <Text variant="muted" className="mt-1">Change the filters in the sidebar to see their dependencies.</Text>
                </Card>
            ) : !data ? (
                <Text variant="muted">Loading...</Text>
            ) : data.repos_synced === 0 ? (
                <Card className="p-8 text-center">
                    <h3 className="text-sm font-semibold text-gray-900">
                        {filterCount > 0 ? 'No dependency data for the repos in the current filter' : 'No dependency data yet'}
                    </h3>
                    <Text variant="muted" className="mt-1">
                        Select repos on the dashboard and run “Sync signals” to read their manifests.
                    </Text>
                </Card>
            ) : (
                <div className="space-y-6">
                    <RuntimeTable runtimes={runtimes} />
                    {data.locked?.repos > 0 && <Vulnerabilities repos={repoFilter} />}
                    {data.locked?.repos > 0 && <PackageFinder repos={repoFilter} />}
                    {hasImports && <UnusedDependencies repos={repoFilter} />}

                    <Card className="overflow-hidden">
                        <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-gray-100">
                            <SearchInput
                                placeholder="Search packages..."
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                className="w-64"
                            />
                            <Select value={ecosystem} onChange={(e) => setEcosystem(e.target.value)} aria-label="Ecosystem" className="w-40">
                                <option value="all">All ecosystems</option>
                                {ecosystems.map(e => <option key={e} value={e}>{e}</option>)}
                            </Select>
                            <Checkbox label="Used in 2+ repos" checked={sharedOnly} onChange={(e) => setSharedOnly(e.target.checked)} />
                            <Checkbox label="Divergent majors only" checked={divergentOnly} onChange={(e) => setDivergentOnly(e.target.checked)} />
                            {hasOwn && <Checkbox label="Own packages only" checked={ownOnly} onChange={(e) => setOwnOnly(e.target.checked)} />}
                            {hasImports && <Checkbox label={`Imported in ${RARELY_IMPORTED} files or fewer`} checked={rarelyOnly} onChange={(e) => setRarelyOnly(e.target.checked)} />}
                            {hasImports && <Checkbox label="Not imported in some repo" checked={unusedOnly} onChange={(e) => setUnusedOnly(e.target.checked)} />}
                            {hasLatest && <Checkbox label="Behind or deprecated" checked={behindOnly} onChange={(e) => setBehindOnly(e.target.checked)} />}
                            <span className="ml-auto text-xs text-gray-500 tabular-nums">
                                {filtered.length > MAX_ROWS ? `Showing ${MAX_ROWS} of ${filtered.length}` : `${filtered.length} packages`}
                            </span>
                        </div>
                        <table className="w-full text-sm" aria-label="Packages">
                            <thead className="bg-gray-50 text-xs uppercase tracking-wider text-gray-500">
                                <tr>
                                    <th className="px-4 py-2 text-left font-semibold">Package</th>
                                    <th className="px-4 py-2 text-left font-semibold">Ecosystem</th>
                                    <th className="px-4 py-2 text-right font-semibold">Repos</th>
                                    <th className="px-4 py-2 text-left font-semibold">Major versions</th>
                                    <th className="px-4 py-2 text-right font-semibold" title="Distinct versions pinned in lockfiles">Pinned versions</th>
                                    <th className="px-4 py-2 text-right font-semibold" title="Source files that import it, tests aside, in the repos whose files were read (JavaScript, TypeScript, Python and PHP). Tooling is not expected to be imported.">Imported in</th>
                                    {hasTree && <th className="px-4 py-2 text-right font-semibold" title="Packages that would leave the lockfiles if it were removed: itself and everything only it brings, added up over the repos. Open a package to simulate it repo by repo.">Would remove</th>}
                                    <th className="px-4 py-2 text-left font-semibold" title="What npm, PyPI or Packagist serves by default, as of the last sync">Latest</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {filtered.slice(0, MAX_ROWS).map(pkg => {
                                    const key = `${pkg.ecosystem}:${pkg.name}`;
                                    return <PackageRow key={key} pkg={pkg} open={openRows.has(key)} onToggle={() => toggleRow(key)} showTree={hasTree} />;
                                })}
                                {filtered.length === 0 && (
                                    <tr><td colSpan={hasTree ? 8 : 7} className="px-4 py-6 text-center text-gray-400">No packages match</td></tr>
                                )}
                            </tbody>
                        </table>
                        {data.latest_versions && !hasLatest && (
                            <p className="border-t border-gray-100 px-4 py-2 text-xs text-gray-500">
                                {data.latest_versions.enabled
                                    ? 'Latest versions are turned on in the policy. They appear after the next sync.'
                                    : <>Latest versions are off. Add <code className="rounded bg-gray-100 px-1 font-mono text-xs">signals: {'{'} latest_versions: true {'}'}</code> to the policy to look them up: the names of npm, PyPI and Composer packages are sent to their registries, never the name of a repo.</>}
                            </p>
                        )}
                    </Card>
                </div>
            )}
        </DashboardLayout>
    );
}
