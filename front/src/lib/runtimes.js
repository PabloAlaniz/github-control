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

/**
 * [{ name, repos, eolRepos, releases: [{ release, eolDate, eol, declarations }] }]
 * Runtimes by name, releases oldest first, declarations by repo.
 */
export function groupRuntimes(runtimes) {
    const byName = new Map();
    for (const runtime of runtimes) {
        const releases = byName.get(runtime.name) ?? new Map();
        const key = runtime.release ?? null;
        const group = releases.get(key) ?? { release: key, eolDate: runtime.eolDate ?? null, eol: runtime.eol ?? null, declarations: [] };
        group.declarations.push(runtime);
        releases.set(key, group);
        byName.set(runtime.name, releases);
    }
    return [...byName.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, releases]) => {
            const sorted = [...releases.values()].sort((a, b) => compareReleases(a.release, b.release));
            for (const group of sorted) group.declarations.sort((a, b) => a.repo.localeCompare(b.repo));
            return {
                name,
                repos: sorted.reduce((sum, group) => sum + group.declarations.length, 0),
                eolRepos: sorted.reduce((sum, group) => sum + (group.eol ? group.declarations.length : 0), 0),
                releases: sorted,
            };
        });
}
