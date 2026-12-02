import { useEffect, useRef } from 'react';
import { AlertCircle, ArrowLeft, CheckCircle2, ExternalLink, Loader2 } from 'lucide-react';
import { Button } from '../../atoms/Button';
import { OwnerPicker } from '../../molecules/OwnerPicker';
import { cn } from '../../../lib/utils';
import { GITHUB_TOKEN_SCOPES, NEW_GITHUB_TOKEN_URL, SCOPE_REASONS } from '../../../lib/github-token';
import { SetupField, fieldInputClass } from './SetupField';
import { SecretInput } from './SecretInput';
import { TokenReport } from './TokenReport';

/**
 * One step: its heading (focused when the step changes, so screen readers
 * announce where the operator is), the fields, and the actions under them.
 * On narrow screens the actions stick to the bottom, under the thumb.
 */
function StepFrame({ title, lede, onSubmit, primary, busy, onBack, error, focusHeading, children }) {
    const heading = useRef(null);
    const form = useRef(null);
    useEffect(() => {
        // A field that took focus for its error keeps it.
        if (focusHeading && !form.current?.contains(document.activeElement)) heading.current?.focus();
    }, [focusHeading]);

    return (
        <form
            ref={form} noValidate onSubmit={(e) => { e.preventDefault(); onSubmit(); }}
            className="setup-step max-md:flex max-md:min-h-[calc(100dvh-5rem)] max-md:flex-col"
        >
            <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight text-balance text-gray-900 focus:outline-none">
                {title}
            </h1>
            {lede && <p className="mt-2 max-w-prose text-[15px] leading-relaxed text-gray-600">{lede}</p>}

            <div className="mt-8 space-y-6 max-md:mb-10">{children}</div>

            <div className="sticky bottom-0 -mx-4 mt-10 max-md:mt-auto border-t border-gray-200 bg-gray-50 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 md:static md:mx-0 md:bg-transparent md:px-0 md:pb-0 md:pt-6">
                {error && (
                    <p role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                        <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                        <span>{error}</span>
                    </p>
                )}
                <div className="flex items-center justify-between gap-3">
                    {onBack ? (
                        <Button type="button" variant="ghost" onClick={onBack} className="h-11 gap-1.5 px-3 active:scale-100">
                            <ArrowLeft size={16} aria-hidden="true" /> Back
                        </Button>
                    ) : <span className="max-md:hidden" />}
                    <Button type="submit" disabled={!!busy} className="h-11 min-w-36 gap-2 px-5 active:scale-100 max-md:flex-1">
                        {busy && <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true" />}
                        {primary}
                    </Button>
                </div>
            </div>
        </form>
    );
}

/** Polite announcements of what the wizard is doing; errors use role="alert". */
function Status({ children, className }) {
    return <div role="status" aria-live="polite" className={className}>{children}</div>;
}

function Command({ children }) {
    return (
        <code className="whitespace-nowrap rounded border border-gray-200 bg-gray-100 px-1.5 py-0.5 font-mono text-[13px] text-gray-900">
            {children}
        </code>
    );
}

export function ServerStep({ wizard, focusHeading }) {
    const { values, set, errors, codeVerified, busy, next } = wizard;
    return (
        <StepFrame
            title="Verify that you run this server"
            lede="Enter the code the server printed at startup. It proves you run this server."
            onSubmit={next}
            primary={busy === 'code' ? 'Checking…' : 'Continue'}
            busy={busy === 'code'}
            focusHeading={focusHeading}
        >
            <SetupField
                id="setup-code" label="Setup code" error={errors.setupCode}
                hint={(
                    <>
                        <p>
                            Find it with <Command>docker logs github-control</Command>, or in the terminal where you
                            ran <Command>npm start</Command>. A restart prints a new one.
                        </p>
                    </>
                )}
            >
                {(field) => (
                    <input
                        {...field}
                        value={values.setupCode}
                        onChange={(e) => set.setupCode(e.target.value)}
                        className={cn(fieldInputClass(errors.setupCode), 'font-mono tracking-wide')}
                        autoComplete="one-time-code" autoCapitalize="off" autoCorrect="off" spellCheck={false}
                        autoFocus={!focusHeading}
                    />
                )}
            </SetupField>
            <Status>
                {codeVerified && (
                    <p className="flex items-center gap-2 text-sm text-green-700">
                        <CheckCircle2 size={16} aria-hidden="true" /> Code accepted.
                    </p>
                )}
            </Status>
        </StepFrame>
    );
}

export function GithubStep({ wizard, focusHeading }) {
    const { values, set, errors, checked, busy, next, back } = wizard;
    const checking = busy === 'token';
    return (
        <StepFrame
            title="Connect GitHub"
            lede="A token lets GitHub Control read your repositories. It stays on this server."
            onSubmit={next} onBack={back}
            primary={checked ? 'Continue' : checking ? 'Checking…' : 'Check token'}
            busy={checking}
            focusHeading={focusHeading}
        >
            <ol className="space-y-6">
                <li className="space-y-3">
                    <p className="text-sm font-medium text-gray-900">
                        <span className="tabular-nums text-gray-600">1.</span>{' '}
                        <a
                            href={NEW_GITHUB_TOKEN_URL} target="_blank" rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-700 underline decoration-blue-700/30 underline-offset-4 hover:decoration-blue-700"
                        >
                            Create a token on GitHub
                            <ExternalLink size={14} aria-hidden="true" />
                            <span className="sr-only">(opens in a new tab)</span>
                        </a>
                    </p>
                    {/* Once the token is checked, its report is the one scope list on screen. */}
                    {!checked && (
                        <div className="ml-4 space-y-2 text-[13px] leading-relaxed text-gray-600">
                            <p>The form opens as a classic token with these scopes ticked. Give it an expiration date.</p>
                            <ul className="space-y-1">
                                {GITHUB_TOKEN_SCOPES.map((scope) => (
                                    <li key={scope}>
                                        <span className="font-mono text-gray-900">{scope}</span> · {SCOPE_REASONS[scope]}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </li>
                <li>
                    <SetupField
                        id="github-token"
                        label={<><span className="tabular-nums text-gray-600">2.</span> Paste it here</>}
                        error={errors.token}
                    >
                        {(field) => (
                            <SecretInput
                                {...field}
                                revealLabel="token"
                                value={values.token}
                                onChange={(e) => set.token(e.target.value)}
                                placeholder="ghp_…"
                                autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
                                className="font-mono"
                                autoFocus={!focusHeading}
                            />
                        )}
                    </SetupField>
                </li>
            </ol>

            <Status>
                {checking && <p className="text-sm text-gray-600">Asking GitHub what this token can reach…</p>}
                {checked && !checking && (
                    <div className="setup-reveal">
                        <TokenReport login={checked.login} owners={checked.owners} report={checked.report} />
                    </div>
                )}
            </Status>

            {checked && (
                <fieldset className="setup-reveal space-y-2">
                    <legend className="text-sm font-medium text-gray-900">Accounts to sync</legend>
                    <OwnerPicker owners={checked.owners} viewer={checked.login} excluded={values.excluded} onChange={set.excluded} />
                    <p className="text-[13px] text-gray-600">
                        Uncheck an account to leave it out. Accounts you join later are synced on their own.
                    </p>
                </fieldset>
            )}
        </StepFrame>
    );
}

export function AccountStep({ wizard, focusHeading }) {
    const { values, set, errors, next, back, confirmBlur } = wizard;
    return (
        <StepFrame
            title="Create your account"
            lede="This is how you sign in to GitHub Control. The server has one account."
            onSubmit={next} onBack={back} primary="Continue"
            focusHeading={focusHeading}
        >
            <SetupField id="admin-username" label="Username" error={errors.username}>
                {(field) => (
                    <input
                        {...field}
                        value={values.username}
                        onChange={(e) => set.username(e.target.value)}
                        className={fieldInputClass(errors.username)}
                        autoComplete="username" autoCapitalize="off" autoCorrect="off" spellCheck={false}
                        autoFocus={!focusHeading}
                    />
                )}
            </SetupField>
            <SetupField id="admin-password" label="Password" hint="At least 8 characters." error={errors.password}>
                {(field) => (
                    <SecretInput
                        {...field} revealLabel="password"
                        value={values.password} onChange={(e) => set.password(e.target.value)}
                        autoComplete="new-password"
                    />
                )}
            </SetupField>
            <SetupField id="admin-confirm" label="Confirm password" error={errors.confirm}>
                {(field) => (
                    <SecretInput
                        {...field} revealLabel="password confirmation"
                        value={values.confirm} onChange={(e) => set.confirm(e.target.value)} onBlur={confirmBlur}
                        autoComplete="new-password"
                    />
                )}
            </SetupField>
        </StepFrame>
    );
}

function ReviewRow({ label, children, onEdit }) {
    return (
        <div className="flex items-start justify-between gap-4 py-3.5">
            <dl className="min-w-0">
                <dt className="text-[13px] text-gray-600">{label}</dt>
                <dd className="mt-0.5 text-sm text-gray-900">{children}</dd>
            </dl>
            {onEdit && (
                <button
                    type="button" onClick={onEdit}
                    className="-my-1 shrink-0 rounded-md px-2 py-1 text-sm font-medium text-blue-700 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                    Edit<span className="sr-only"> {label.toLowerCase()}</span>
                </button>
            )}
        </div>
    );
}

function StorageChoice({ options, driver, onChange }) {
    const chosen = options.find((option) => option.id === driver) ?? options[0];
    return (
        <details className="group">
            <summary className="flex cursor-pointer list-none items-start justify-between gap-4 py-3.5 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0">
                    <span className="block text-[13px] text-gray-600">Where data is kept</span>
                    <span className="mt-0.5 block text-sm text-gray-900">
                        {chosen?.label}{chosen === options[0] && <span className="text-gray-600"> · recommended</span>}
                    </span>
                </span>
                <span className="-my-1 shrink-0 rounded-md px-2 py-1 text-sm font-medium text-blue-700 group-hover:bg-blue-50">
                    <span className="group-open:hidden">Change</span>
                    <span className="hidden group-open:inline">Done</span>
                </span>
            </summary>
            <fieldset className="space-y-2 pb-4">
                <legend className="sr-only">Where data is kept</legend>
                {options.map((option) => (
                    <label
                        key={option.id}
                        className={cn(
                            'flex cursor-pointer items-start gap-3 rounded-lg border bg-white p-3 transition-colors focus-within:ring-2 focus-within:ring-blue-500',
                            driver === option.id ? 'border-blue-600' : 'border-gray-300 hover:border-gray-400',
                        )}
                    >
                        <input
                            type="radio" name="storage" value={option.id}
                            checked={driver === option.id} onChange={() => onChange(option.id)}
                            className="mt-0.5 h-4 w-4 accent-blue-600 focus:outline-none"
                            aria-describedby={`storage-${option.id}-description`}
                        />
                        <span>
                            <span className="block text-sm font-medium text-gray-900">{option.label}</span>
                            <span id={`storage-${option.id}-description`} className="block text-[13px] text-gray-600">{option.description}</span>
                        </span>
                    </label>
                ))}
            </fieldset>
        </details>
    );
}

export function ReviewStep({ wizard, focusHeading }) {
    const { values, set, needs, checked, busy, next, back, goTo, formError, storageOptions, steps } = wizard;
    const provided = (id) => steps.find((step) => step.id === id)?.provided;
    const synced = checked ? checked.owners.length - values.excluded.length : null;

    return (
        <StepFrame
            title="Review and finish"
            lede="You can change all of this later in Settings."
            onSubmit={next} onBack={back}
            primary={busy === 'saving' ? 'Finishing…' : 'Finish setup'}
            busy={busy === 'saving'}
            error={formError}
            focusHeading={focusHeading}
        >
            <div className="divide-y divide-gray-200 border-y border-gray-200">
                <ReviewRow label="Server">Setup code verified</ReviewRow>
                {provided('github') ? (
                    <ReviewRow label="GitHub">Token set by the environment</ReviewRow>
                ) : (
                    <ReviewRow label="GitHub" onEdit={() => goTo('github')}>
                        {checked ? (
                            <>
                                <span className="font-mono">@{checked.login}</span>
                                <span className="text-gray-600"> · syncing {synced} of {checked.owners.length} accounts</span>
                                {values.excluded.length > 0 && (
                                    <span className="mt-0.5 block text-[13px] text-gray-600">
                                        Left out: <span className="font-mono">{values.excluded.join(', ')}</span>
                                    </span>
                                )}
                            </>
                        ) : 'Token not checked'}
                    </ReviewRow>
                )}
                {provided('account') ? (
                    <ReviewRow label="Account">Set by the environment</ReviewRow>
                ) : (
                    <ReviewRow label="Account" onEdit={() => goTo('account')}>
                        <span className="font-mono">{values.username.trim()}</span>
                    </ReviewRow>
                )}
                {needs.storage && storageOptions.length > 0 && (
                    <StorageChoice options={storageOptions} driver={values.driver} onChange={set.driver} />
                )}
            </div>
            <p className="text-[13px] leading-relaxed text-gray-600">
                When you finish, the first sync starts on its own. The dashboard shows its progress.
            </p>
        </StepFrame>
    );
}
