import { LANGUAGE_COLORS } from './constants';

export function formatTimeAgo(dateString) {
    if (!dateString) return '';
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now - date;
    const diffSecs = Math.floor(diffMs / 1000);
    const diffMins = Math.floor(diffSecs / 60);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffSecs < 60) return 'just now';
    if (diffMins < 60) return `${diffMins} min${diffMins > 1 ? 's' : ''} ago`;
    if (diffHours < 24) return `${diffHours} hour${diffHours > 1 ? 's' : ''} ago`;
    if (diffDays < 30) return `${diffDays}d ago`;

    const months = Math.floor(diffDays / 30);
    if (months < 12) return `${months}mo ago`;

    const years = Math.floor(months / 12);
    return `${years}y ago`;
}

/**
 * Parses a calendar date ("YYYY-MM-DD") as local midnight. `new Date("2026-12-02")`
 * reads it as UTC midnight, which west of UTC shows as the previous day.
 */
export function parseLocalDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
    if (!match) return new Date(value);
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function formatBytes(bytes, decimals = 2) {
    if (!+bytes) return '0 Bytes';

    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];

    const i = Math.floor(Math.log(bytes) / Math.log(k));

    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

export function getLanguageColor(language) {
    // Use constants map or default
    return LANGUAGE_COLORS[language] || LANGUAGE_COLORS.Unknown || '#6b7280';
}

/**
 * Days since the last commit on a repo. Tries lastCommitAt then pushedAt then lastCommitDate.
 * Returns null if no usable date is available.
 */
export function daysSinceLastCommit(repo) {
    const raw = repo?.lastCommitAt || repo?.pushedAt || repo?.lastCommitDate;
    if (!raw) return null;
    const t = new Date(raw).getTime();
    if (Number.isNaN(t)) return null;
    return Math.floor((Date.now() - t) / (1000 * 60 * 60 * 24));
}

/**
 * Repo is "stale" when it has commits but is no longer active: its last commit is
 * at least `activity.active_days` of the policy old (the server sets `activityStatus`).
 * Repos without commit data are not considered stale (returns false).
 */
export function isStale(repo) {
    if (daysSinceLastCommit(repo) === null) return false;
    return repo.activityStatus === 'inactive' || repo.activityStatus === 'abandoned';
}

const LINE_CLASSES = { code: 'code', data: 'data', docs: 'docs', generated: 'generated', vendored: 'vendored' };

/**
 * What a LOC figure is made of, for a tooltip: code lines per language, then
 * every line by kind of file. Empty when the item has not been counted yet.
 */
export function describeLines(item) {
    const breakdown = item?.locBreakdown;
    if (!breakdown?.languages) return '';
    const n = (value) => Number(value ?? 0).toLocaleString();
    const languages = Object.entries(breakdown.languages)
        .filter(([, l]) => l.code > 0)
        .sort(([, a], [, b]) => b.code - a.code)
        .slice(0, 6)
        .map(([name, l]) => `${name} ${n(l.code)}`);
    const classes = Object.entries(breakdown.classes ?? {})
        .filter(([, lines]) => lines > 0)
        .sort(([, a], [, b]) => b - a)
        .map(([kind, lines]) => `${LINE_CLASSES[kind] ?? kind} ${n(lines)}`);
    return [
        `Code lines (no blanks or comments): ${n(item.loc)}${languages.length ? ` — ${languages.join(', ')}` : ''}`,
        item.totalLines != null ? `All lines: ${n(item.totalLines)}${classes.length ? ` — ${classes.join(', ')}` : ''}` : null,
    ].filter(Boolean).join('\n');
}
