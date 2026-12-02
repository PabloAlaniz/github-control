/**
 * Scopes the GitHub token needs: `repo` to read and act on repositories,
 * `read:org` to list organizations whose membership is private, `workflow`
 * to add the coverage report workflow to a repo. Mirrors back/src/lib/github/token-info.ts.
 */
export const GITHUB_TOKEN_SCOPES = ['repo', 'read:org', 'workflow'];

/** Why each scope is asked for, in the words the wizard and Settings show. */
export const SCOPE_REASONS: Record<string, string> = {
    repo: 'Read your repositories, including private ones',
    'read:org': 'See organizations whose membership is private',
    workflow: 'Add the coverage report workflow when you ask for it',
};

/** What a missing scope costs, shown next to it. */
export const MISSING_SCOPE_EFFECTS: Record<string, string> = {
    repo: 'Nothing can be synced without it.',
    'read:org': 'Organizations whose membership is private will not appear.',
    workflow: 'Adding the coverage workflow to a repo will fail.',
};

/** GitHub's new classic token form with the scopes and a name already filled in. */
export const NEW_GITHUB_TOKEN_URL =
    `https://github.com/settings/tokens/new?scopes=${GITHUB_TOKEN_SCOPES.join(',')}&description=github-control`;

export interface TokenReport {
    kind: 'classic' | 'fine-grained' | 'other';
    scopes: string[] | null;
    missingScopes: string[];
    expiresAt: string | null;
}

/** "12 Mar 2027", or null when the token does not expire. */
export function formatExpiry(expiresAt: string | null, locale?: string): string | null {
    if (!expiresAt) return null;
    const date = new Date(expiresAt);
    if (Number.isNaN(date.getTime())) return null;
    return date.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Whole days until the token expires; negative once it has. */
export function daysUntil(expiresAt: string, now = Date.now()): number {
    return Math.floor((new Date(expiresAt).getTime() - now) / 86_400_000);
}
