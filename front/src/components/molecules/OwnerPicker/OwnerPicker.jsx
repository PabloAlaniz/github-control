import { Checkbox } from '../../atoms/Checkbox';

const sameLogin = (a, b) => a.toLowerCase() === b.toLowerCase();

function describe(owner, viewer) {
    const kind = viewer && sameLogin(owner.login, viewer)
        ? 'Your account'
        : owner.type === 'Organization' ? 'Organization' : 'User';
    return `${kind} · ${owner.repos} ${owner.repos === 1 ? 'repo' : 'repos'}`;
}

/**
 * The accounts a GitHub token can see repos of, each with a checkbox. Ticked
 * means synced; `excluded` holds the logins that are left out.
 */
export function OwnerPicker({ owners, excluded, onChange, viewer, disabled = false }) {
    const isExcluded = (login) => excluded.some((other) => sameLogin(other, login));
    const toggle = (login) => onChange(
        isExcluded(login) ? excluded.filter((other) => !sameLogin(other, login)) : [...excluded, login],
    );

    if (owners.length === 0) {
        return <p className="text-sm text-gray-500">This token cannot see any repository yet.</p>;
    }

    return (
        <ul role="group" aria-label="Accounts to sync" className="divide-y divide-gray-100 rounded-lg border border-gray-200">
            {owners.map((owner) => (
                <li key={owner.login} className="flex items-center justify-between gap-3 px-3 py-2">
                    <Checkbox
                        label={<span className="font-mono">{owner.login}</span>}
                        checked={!isExcluded(owner.login)}
                        disabled={disabled}
                        onChange={() => toggle(owner.login)}
                    />
                    <span className="text-xs text-gray-500">{describe(owner, viewer)}</span>
                </li>
            ))}
        </ul>
    );
}
