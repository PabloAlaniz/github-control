import { AlertTriangle, CalendarClock, CheckCircle2, Check } from 'lucide-react';
import {
    GITHUB_TOKEN_SCOPES, MISSING_SCOPE_EFFECTS, SCOPE_REASONS, daysUntil, formatExpiry,
} from '../../../lib/github-token';

function plural(count, one, many = `${one}s`) {
    return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

function expiryText(expiresAt) {
    const date = formatExpiry(expiresAt);
    if (!date) return 'Does not expire. Consider giving the next one an expiration date.';
    const days = daysUntil(expiresAt);
    if (days < 0) return `Expired on ${date}.`;
    if (days === 0) return `Expires today (${date}).`;
    return `Expires on ${date}, in ${plural(days, 'day')}.`;
}

/**
 * What GitHub said about the token: whose it is, what it reaches, which of
 * the needed scopes it has and when it stops working.
 */
export function TokenReport({ login, owners, report }) {
    const repos = owners.reduce((sum, owner) => sum + owner.repos, 0);
    const missing = report?.missingScopes ?? [];
    const scopesKnown = report?.kind === 'classic' && Array.isArray(report.scopes);

    return (
        <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 border-b border-gray-200 px-4 py-3.5">
                <CheckCircle2 size={20} className="shrink-0 self-center text-green-700" aria-hidden="true" />
                <p className="text-base font-semibold text-gray-900">
                    Connected as <span className="font-mono">@{login}</span>
                </p>
                <p className="text-sm tabular-nums text-gray-600">
                    {plural(owners.length, 'account')} · {plural(repos, 'repository', 'repositories')}
                </p>
            </div>

            <ul className="setup-scopes divide-y divide-gray-100">
                {scopesKnown && GITHUB_TOKEN_SCOPES.map((scope) => {
                    const lacks = missing.includes(scope);
                    return (
                        <li key={scope} className="flex gap-3 px-4 py-2.5">
                            {lacks
                                ? <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
                                : <Check size={16} className="mt-0.5 shrink-0 text-green-700" aria-hidden="true" />}
                            <div className="min-w-0 text-sm">
                                <span className="font-mono text-gray-900">{scope}</span>
                                <span className="sr-only">{lacks ? ' (missing)' : ' (granted)'}</span>
                                <span className="text-gray-600"> · {SCOPE_REASONS[scope]}</span>
                                {lacks && (
                                    <p className="text-amber-800">
                                        Missing. {MISSING_SCOPE_EFFECTS[scope]} To fix it, create a new token with{' '}
                                        <span className="font-mono">{scope}</span> ticked and check it again.
                                    </p>
                                )}
                            </div>
                        </li>
                    );
                })}
                {report?.kind === 'fine-grained' && (
                    <li className="flex gap-3 px-4 py-2.5 text-sm">
                        <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
                        <p className="text-gray-700">
                            This is a fine-grained token: it reaches the repositories of one account only.
                            A classic token sees all your organizations.
                        </p>
                    </li>
                )}
                {report && (
                    <li className="flex gap-3 px-4 py-2.5 text-sm text-gray-700">
                        <CalendarClock size={16} className="mt-0.5 shrink-0 text-gray-600" aria-hidden="true" />
                        <p>{expiryText(report.expiresAt)}</p>
                    </li>
                )}
            </ul>
        </div>
    );
}
