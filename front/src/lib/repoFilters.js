// Health and priority filters of the repos sidebar, shared by every view that
// lists or aggregates repos (health table, testing table, metrics).

import { matchesSignalFilter } from './signals';

/** A boolean health field of a repo; for a monorepo, the combined value of its apps. */
export function aggregateBool(repo, field) {
    if (!repo.isMonorepo || !repo.apps?.length) return repo[field];
    const values = repo.apps.map(a => a[field]);
    if (values.some(v => v === false)) return false;
    if (values.every(v => v === true)) return true;
    return null;
}

const lacks = (repo, field) => {
    const value = aggregateBool(repo, field);
    return value === false || value === null;
};

/** Does a repo pass the sidebar's Health filter? */
export function matchesHealthFilter(repo, healthFilter) {
    switch (healthFilter) {
        case 'all': return true;
        case 'needs-ci': return lacks(repo, 'hasCi');
        case 'needs-tests': return lacks(repo, 'hasTests');
        case 'needs-readme': return lacks(repo, 'hasReadme');
        case 'needs-roadmap': return repo.hasRoadmap === false || repo.hasRoadmap === null;
        case 'unchecked': return repo.hasCi === null && repo.hasTests === null && repo.hasReadme === null;
        case 'deleted': return repo.isDeleted === true;
        case 'paused': return repo.priority === 'paused';
        default:
            // Signal-based filters (needs-standards, security-alerts, ...); unknown values filter nothing.
            return matchesSignalFilter({}, healthFilter) === null ? true : !!matchesSignalFilter(repo, healthFilter);
    }
}

/** Does a repo pass the sidebar's Priority filter? */
export function matchesPriorityFilter(repo, priorityFilter) {
    if (priorityFilter === 'all') return true;
    if (priorityFilter === 'none') return !repo.priority;
    return repo.priority === priorityFilter;
}
