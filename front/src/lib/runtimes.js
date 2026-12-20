// Groups the flat list of runtime declarations (one per repo) by runtime and release.

/** "3.9" before "3.10"; a release that could not be read goes last. */
function compareReleases(a, b) {
    if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
    const left = a.split('.').map(Number);
    const right = b.split('.').map(Number);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
        const diff = (left[i] ?? 0) - (right[i] ?? 0);
        if (diff !== 0) return diff;
    }
    return 0;
}

/** The releases a repo is known to run, oldest first. Empty when only what it supports is declared. */
export const runsOf = (runtime) => (Array.isArray(runtime.runs) ? runtime.runs : []);

/**
 * What to show for a runtime: the releases the repo runs when that is known
 * ("22", "18, 20, 22"), otherwise what its declaration allows: "20", "20+"
 * (a minimum), "18 - 22" (a range).
 */
export const supportsOf = (runtime) => (runsOf(runtime).length > 0 ? runsOf(runtime).join(', ') : runtime.supports ?? runtime.release ?? null);

/**
 * [{ name, repos, eolRepos, releases: [{ release, supports, ran, open, eolDate, eol, minEolDate, minEol, declarations }] }]
 * Runtimes by name, then by what each repo runs or, when that is not known
 * (`ran` false), by what its declaration allows: a release, or a range of
 * them. Oldest first, a release before the ranges that start at it,
 * declarations by repo.
 */
export function groupRuntimes(runtimes) {
    const byName = new Map();
    for (const runtime of runtimes) {
        const releases = byName.get(runtime.name) ?? new Map();
        const key = supportsOf(runtime);
        const ran = runsOf(runtime).length > 0;
        const group = releases.get(key) ?? {
            release: (ran ? runsOf(runtime)[0] : runtime.release) ?? null, supports: key, ran, open: !ran && runtime.open === true,
            eolDate: runtime.eolDate ?? null, eol: runtime.eol ?? null,
            minEolDate: runtime.minEolDate ?? null, minEol: runtime.min_eol ?? null,
            declarations: [],
        };
        // "20" where one repo runs it and another only declares it: known to run only when all of them do.
        group.ran = group.ran && ran;
        group.declarations.push(runtime);
        releases.set(key, group);
        byName.set(runtime.name, releases);
    }
    return [...byName.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, releases]) => {
            const sorted = [...releases.values()].sort((a, b) =>
                compareReleases(a.release, b.release) || Number(a.supports !== a.release) - Number(b.supports !== b.release) || String(a.supports).localeCompare(String(b.supports), undefined, { numeric: true }));
            for (const group of sorted) group.declarations.sort((a, b) => a.repo.localeCompare(b.repo));
            return {
                name,
                repos: sorted.reduce((sum, group) => sum + group.declarations.length, 0),
                eolRepos: sorted.reduce((sum, group) => sum + (group.eol ? group.declarations.length : 0), 0),
                releases: sorted,
            };
        });
}
