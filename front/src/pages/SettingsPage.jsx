import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '../components/atoms/Card';
import { Input } from '../components/atoms/Input';
import { Button } from '../components/atoms/Button';
import { Text } from '../components/atoms/Text';
import { OwnerPicker } from '../components/molecules/OwnerPicker';
import { apiFetch } from '../lib/api';
import { MISSING_SCOPE_EFFECTS, NEW_GITHUB_TOKEN_URL, formatExpiry } from '../lib/github-token';

/** What GitHub said about the token just saved: missing scopes and when it expires. */
function TokenNotes({ info }) {
    if (!info) return null;
    const expiry = formatExpiry(info.expiresAt);
    return (
        <ul role="status" className="space-y-1 text-xs text-gray-700">
            {info.missingScopes.map((scope) => (
                <li key={scope} className="text-amber-800">
                    The token lacks <span className="font-mono">{scope}</span>. {MISSING_SCOPE_EFFECTS[scope]}
                </li>
            ))}
            {info.kind === 'fine-grained' && (
                <li className="text-amber-800">This is a fine-grained token: it reaches the repositories of one account only.</li>
            )}
            <li>{expiry ? `The token expires on ${expiry}.` : 'The token does not expire.'}</li>
        </ul>
    );
}

const LOCKED_NOTE = 'Set by an environment variable on the server.';

function Field({ id, label, hint, locked, children }) {
    return (
        <div className="space-y-1">
            <label htmlFor={id} className="text-sm font-medium text-gray-700">{label}</label>
            {children}
            <p className="text-xs text-gray-500">{locked ? LOCKED_NOTE : hint}</p>
        </div>
    );
}

function Section({ title, children }) {
    return (
        <fieldset className="space-y-3 border-t border-gray-200 pt-4">
            <legend className="text-sm font-semibold text-gray-900 pr-2">{title}</legend>
            {children}
        </fieldset>
    );
}

const BASELINE_CHOICES = [['on', 'Must be on'], ['off', 'Must be off'], ['ignore', 'Not checked']];
const toChoice = (expected) => (expected === null ? 'ignore' : expected ? 'on' : 'off');
/** `{ setting: 'on' | 'off' | 'ignore' }` as the `{ setting: expected }` map the API takes. */
const toBaseline = (choices) => Object.fromEntries(
    Object.entries(choices).filter(([, choice]) => choice !== 'ignore').map(([key, choice]) => [key, choice === 'on']),
);
const choicesOf = (options = []) => Object.fromEntries(options.map((option) => [option.key, toChoice(option.expected)]));

/** The same accounts, whatever their order or letter case. */
const sameAccounts = (a, b) => [...a].map((x) => x.toLowerCase()).sort().join(',') === [...b].map((x) => x.toLowerCase()).sort().join(',');

/** A secret GitHub can sign with: 40 hex characters from the browser's random source. */
function randomSecret() {
    return [...crypto.getRandomValues(new Uint8Array(20))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const WEBHOOK_EVENTS = 'Workflow runs, Pull requests, Pull request reviews, Issues, Check suites, Releases, Dependabot alerts, Code scanning alerts, Secret scanning alerts, Repositories, Branch protection rules';

/** Change the server's settings without editing its config file. */
export function SettingsPage() {
    const navigate = useNavigate();
    const [settings, setSettings] = useState(null);
    const [loadError, setLoadError] = useState('');
    const [token, setToken] = useState('');
    const [accounts, setAccounts] = useState(null);
    const [accountsError, setAccountsError] = useState('');
    const [excluded, setExcluded] = useState([]);
    const [interval, setIntervalHours] = useState('24');
    const [badges, setBadges] = useState(false);
    const [statusPage, setStatusPage] = useState(false);
    const [webhookSecret, setWebhookSecret] = useState('');
    const [baseline, setBaseline] = useState({});
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(false);
    const [saving, setSaving] = useState(false);

    const apply = (next) => {
        setSettings(next);
        if (!next.editable) return;
        setExcluded(next.githubExcludedOwners ?? []);
        setIntervalHours(String(next.syncIntervalHours));
        setBadges(next.publicBadges);
        setStatusPage(!!next.publicStatus);
        setBaseline(choicesOf(next.repoBaseline));
        setToken('');
        setWebhookSecret('');
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
    };

    useEffect(() => {
        let active = true;
        apiFetch('/api/settings')
            .then(async (res) => {
                if (!res.ok) throw new Error('Could not load the settings');
                const body = await res.json();
                if (active) apply(body);
            })
            .catch((err) => { if (active) setLoadError(err.message); });
        return () => { active = false; };
    }, []);

    // Asked again after every save: a new token sees other accounts.
    useEffect(() => {
        if (!settings?.editable) return undefined;
        let active = true;
        apiFetch('/api/settings/github/owners')
            .then(async (res) => {
                const body = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(body.error || 'Could not list the accounts');
                if (active) { setAccounts(body); setAccountsError(''); }
            })
            .catch((err) => { if (active) { setAccounts(null); setAccountsError(err.message); } });
        return () => { active = false; };
    }, [settings]);

    const isLocked = (name) => settings?.locked?.includes(name);

    async function handleSubmit(e) {
        e.preventDefault();
        setError('');
        setSaved(false);

        // Send only what changed.
        const patch = {};
        if (token.trim()) patch.githubToken = token.trim();
        if (!sameAccounts(excluded, settings.githubExcludedOwners ?? [])) patch.githubExcludedOwners = excluded;
        if (Number(interval) !== settings.syncIntervalHours) patch.syncIntervalHours = Number(interval);
        if (badges !== settings.publicBadges) patch.publicBadges = badges;
        if (statusPage !== !!settings.publicStatus) patch.publicStatus = statusPage;
        if (JSON.stringify(toBaseline(baseline)) !== JSON.stringify(toBaseline(choicesOf(settings.repoBaseline)))) {
            patch.repoBaseline = toBaseline(baseline);
        }
        if (webhookSecret.trim()) patch.webhookSecret = webhookSecret.trim();
        if (newPassword || currentPassword) {
            if (newPassword !== confirmPassword) {
                setError('The new passwords do not match');
                return;
            }
            patch.password = { current: currentPassword, next: newPassword };
        }
        if (Object.keys(patch).length === 0) {
            setError('Nothing to save');
            return;
        }

        setSaving(true);
        try {
            const res = await apiFetch('/api/settings', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(patch),
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) {
                const fieldErrors = Object.values(body.details?.fieldErrors ?? {}).flat();
                throw new Error([body.error, ...fieldErrors].filter(Boolean).join(': ') || 'Could not save the settings');
            }
            apply(body);
            setSaved(true);
        } catch (err) {
            setError(err.message);
        } finally {
            setSaving(false);
        }
    }

    return (
        <div className="min-h-screen bg-gray-50 p-4">
            <div className="max-w-lg mx-auto space-y-4">
                <Button variant="ghost" onClick={() => navigate('/')} className="gap-2">
                    <ArrowLeft className="w-4 h-4" />
                    Dashboard
                </Button>
                <Card>
                    <CardHeader>
                        <CardTitle className="text-xl">Settings</CardTitle>
                        {settings?.editable && (
                            <Text variant="muted">
                                Signed in as {settings.username || 'unknown'} · storage: {settings.storageDriver}
                            </Text>
                        )}
                    </CardHeader>
                    <CardContent>
                        {loadError && <Text className="text-red-600">{loadError}</Text>}
                        {!settings && !loadError && <Text variant="muted">Loading…</Text>}
                        {settings && !settings.editable && (
                            <Text variant="muted">
                                This server takes its settings from its deployment configuration; they cannot be changed here.
                            </Text>
                        )}
                        {settings?.editable && (
                            <form onSubmit={handleSubmit} className="space-y-5">
                                {error && (
                                    <div role="alert" className="bg-red-50 text-red-600 text-sm p-3 rounded-lg border border-red-200">
                                        {error}
                                    </div>
                                )}
                                {saved && (
                                    <div role="status" className="bg-green-50 text-green-700 text-sm p-3 rounded-lg border border-green-200">
                                        Settings saved.
                                    </div>
                                )}

                                <Section title="GitHub access">
                                    <Field
                                        id="settings-token" label="Personal access token" locked={isLocked('githubToken')}
                                        hint={(
                                            <>
                                                {settings.githubTokenSet ? 'A token is set. Leave blank to keep it.' : 'No token set.'}{' '}
                                                <a
                                                    href={NEW_GITHUB_TOKEN_URL} target="_blank" rel="noopener noreferrer"
                                                    className="font-medium text-blue-600 hover:underline"
                                                >
                                                    Create a new token on GitHub ↗
                                                </a>
                                            </>
                                        )}
                                    >
                                        <Input
                                            id="settings-token" type="password" value={token} autoComplete="off"
                                            placeholder="ghp_…" disabled={isLocked('githubToken')}
                                            onChange={(e) => setToken(e.target.value)}
                                        />
                                    </Field>
                                    <TokenNotes info={settings.githubToken} />
                                    <div className="space-y-2">
                                        <p className="text-sm font-medium text-gray-700">Accounts to sync</p>
                                        {accountsError && <p role="alert" className="text-xs text-red-600">{accountsError}</p>}
                                        {!accounts && !accountsError && <p className="text-xs text-gray-500">Loading the accounts…</p>}
                                        {accounts && (
                                            <OwnerPicker
                                                owners={accounts.owners} viewer={accounts.viewer}
                                                excluded={excluded} onChange={setExcluded}
                                                disabled={isLocked('githubExcludedOwners')}
                                            />
                                        )}
                                        <p className="text-xs text-gray-500">
                                            {isLocked('githubExcludedOwners')
                                                ? LOCKED_NOTE
                                                : 'Every account your token can see is synced. Untick the ones to leave out; it applies from the next sync.'}
                                        </p>
                                        {settings.githubOrgs?.length > 0 && (
                                            <p className="text-xs text-gray-500">
                                                Added by GITHUB_ORGS: {settings.githubOrgs.join(', ')}.
                                            </p>
                                        )}
                                    </div>
                                </Section>

                                <Section title="Sync">
                                    <Field
                                        id="settings-interval" label="Hours between automatic syncs"
                                        locked={isLocked('syncIntervalHours')} hint="0 turns the automatic sync off."
                                    >
                                        <Input
                                            id="settings-interval" type="number" min="0" max="720" value={interval}
                                            disabled={isLocked('syncIntervalHours')}
                                            onChange={(e) => setIntervalHours(e.target.value)}
                                        />
                                    </Field>
                                </Section>

                                <Section title="Real time (GitHub webhooks)">
                                    <p className="text-xs text-gray-500">
                                        Without a webhook, a failed build or a new pull request shows up at the next sync. With one, GitHub tells
                                        this server as it happens. {settings.webhookSecretSet
                                            ? <span className="font-medium text-green-700">A secret is configured: webhooks are on.</span>
                                            : <span className="font-medium text-gray-700">No secret yet: webhooks are off.</span>}
                                    </p>
                                    <Field id="webhook-secret" label={settings.webhookSecretSet ? 'Replace the secret' : 'Secret'} locked={isLocked('webhookSecret')}
                                        hint="At least 20 characters. It is shown only now: copy it into the webhook on GitHub before saving.">
                                        <div className="flex gap-2">
                                            <Input id="webhook-secret" value={webhookSecret} disabled={isLocked('webhookSecret')} autoComplete="off"
                                                onChange={(e) => setWebhookSecret(e.target.value)} placeholder={settings.webhookSecretSet ? 'Leave empty to keep the current one' : ''} />
                                            <Button type="button" variant="outline" disabled={isLocked('webhookSecret')} onClick={() => setWebhookSecret(randomSecret())}>
                                                Generate
                                            </Button>
                                        </div>
                                    </Field>
                                    <ol className="list-decimal space-y-1 pl-5 text-xs text-gray-600">
                                        <li>On GitHub, open the organization&apos;s (or a repo&apos;s) Settings, then Webhooks, then Add webhook.</li>
                                        <li>Payload URL: <code className="break-all">{window.location.origin}/api/webhooks/github</code> (it must be reachable from GitHub).</li>
                                        <li>Content type: <code>application/json</code>. Secret: the one above.</li>
                                        <li>Choose &quot;Let me select individual events&quot;: {WEBHOOK_EVENTS}.</li>
                                    </ol>
                                </Section>

                                <Section title="Public pages">
                                    <label className="flex items-start gap-3 text-sm text-gray-700">
                                        <input
                                            type="checkbox" checked={badges} className="mt-1"
                                            disabled={isLocked('publicBadges')} onChange={(e) => setBadges(e.target.checked)}
                                        />
                                        <span>
                                            Serve public SVG badges
                                            <span className="block text-xs text-gray-500">
                                                {isLocked('publicBadges') ? LOCKED_NOTE : 'Badges and cards anyone can fetch, without signing in. Only for public repositories.'}
                                            </span>
                                        </span>
                                    </label>
                                    <label className="flex items-start gap-3 text-sm text-gray-700">
                                        <input
                                            type="checkbox" checked={statusPage} className="mt-1"
                                            disabled={isLocked('publicStatus')} onChange={(e) => setStatusPage(e.target.checked)}
                                        />
                                        <span>
                                            Serve a public status page
                                            <span className="block text-xs text-gray-500">
                                                {isLocked('publicStatus') ? LOCKED_NOTE : 'Anyone can open /status: the name, state and uptime of your active services. No URLs or repos.'}
                                            </span>
                                        </span>
                                    </label>
                                    <p className="text-xs text-gray-500">
                                        Snippets to copy are on the <a href="/embeds" className="text-blue-600 hover:underline">Badges and embeds</a> page.
                                    </p>
                                </Section>

                                <p className="text-xs text-gray-500 border-t border-gray-200 pt-4">
                                    The settings baseline, the health score weights, checks of your own and the alert thresholds
                                    can be kept as one document on the <a href="/policy" className="text-blue-600 hover:underline">Policy</a> page.
                                </p>

                                {settings.repoBaseline?.length > 0 && (
                                    <Section title="Repo settings baseline">
                                        <p className="text-xs text-gray-500">
                                            {isLocked('repoBaseline')
                                                ? LOCKED_NOTE
                                                : 'What every repository is expected to have. Repos that differ are flagged as drift; nothing changes on GitHub until you apply the baseline to a repo.'}
                                        </p>
                                        {settings.repoBaseline.map((option) => (
                                            <label key={option.key} htmlFor={`baseline-${option.key}`} className="flex items-center justify-between gap-3 text-sm text-gray-700">
                                                <span>{option.label}</span>
                                                <select
                                                    id={`baseline-${option.key}`}
                                                    value={baseline[option.key] ?? 'ignore'}
                                                    disabled={isLocked('repoBaseline')}
                                                    onChange={(e) => setBaseline((prev) => ({ ...prev, [option.key]: e.target.value }))}
                                                    className="rounded-md border border-gray-300 bg-white px-2 py-1 text-sm disabled:bg-gray-100"
                                                >
                                                    {BASELINE_CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                                </select>
                                            </label>
                                        ))}
                                    </Section>
                                )}

                                <Section title="Change password">
                                    {isLocked('password') ? (
                                        <Text variant="muted">{LOCKED_NOTE}</Text>
                                    ) : (
                                        <>
                                            <Field id="settings-current-password" label="Current password">
                                                <Input
                                                    id="settings-current-password" type="password" value={currentPassword}
                                                    autoComplete="current-password" onChange={(e) => setCurrentPassword(e.target.value)}
                                                />
                                            </Field>
                                            <Field id="settings-new-password" label="New password" hint="At least 8 characters.">
                                                <Input
                                                    id="settings-new-password" type="password" value={newPassword} minLength={8}
                                                    autoComplete="new-password" onChange={(e) => setNewPassword(e.target.value)}
                                                />
                                            </Field>
                                            <Field id="settings-confirm-password" label="Confirm new password">
                                                <Input
                                                    id="settings-confirm-password" type="password" value={confirmPassword}
                                                    autoComplete="new-password" onChange={(e) => setConfirmPassword(e.target.value)}
                                                />
                                            </Field>
                                        </>
                                    )}
                                </Section>

                                <Button type="submit" disabled={saving} className="w-full">
                                    {saving ? 'Saving…' : 'Save settings'}
                                </Button>
                            </form>
                        )}
                    </CardContent>
                </Card>
            </div>
        </div>
    );
}
