import { AlertCircle, RefreshCw } from 'lucide-react';
import { Button } from '../../atoms/Button';

function progressText({ progress }) {
    if (!progress || progress.phase === 'refreshing' || !progress.total) {
        return 'Finding your repositories on GitHub…';
    }
    return `Checking health, CI and traffic: ${progress.done} of ${progress.total} repositories`;
}

/** The phase, for screen readers: changes a few times per run, not once per repo. */
function phaseText({ progress }) {
    if (!progress || progress.phase === 'refreshing' || !progress.total) return 'Finding your repositories on GitHub.';
    return `Checking ${progress.total} repositories.`;
}

/**
 * What the dashboard shows while it has no repositories: the first sync in
 * progress, why it failed, or how to start one. Replaces "no results" on a
 * fresh instance, where nothing has been filtered out.
 */
export function FirstSync({ sync, welcome = false, onOpenSettings }) {
    const { running, progress, lastRun, error, start } = sync;
    const determinate = running && progress?.phase === 'syncing' && progress.total > 0;
    const percent = determinate ? Math.round((progress.done / progress.total) * 100) : null;
    const failed = !running && (error || lastRun?.error);
    const emptyRun = !running && !failed && lastRun && lastRun.repos?.total === 0;

    let title;
    let body;
    if (running) {
        title = welcome ? 'You are set up. Your first sync is running' : 'Syncing your repositories';
        body = 'Repositories appear here as soon as the sync finishes. It keeps going on the server if you leave this page.';
    } else if (failed) {
        title = 'The sync did not finish';
        body = error || lastRun.error;
    } else if (emptyRun) {
        title = 'This token cannot see any repository';
        body = 'Check the accounts to sync and the token in Settings, then sync again.';
    } else {
        title = 'No repositories yet';
        body = 'Run a sync to bring in the repositories your token can see.';
    }

    return (
        <section aria-labelledby="first-sync-title" className="mx-auto max-w-xl py-16">
            <h2 id="first-sync-title" className="text-xl font-semibold tracking-tight text-balance text-gray-900">{title}</h2>
            <p className={failed ? 'mt-2 flex items-start gap-2 text-sm text-red-700' : 'mt-2 text-[15px] leading-relaxed text-gray-600'}>
                {failed && <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />}
                <span>{body}</span>
            </p>

            {/* Announces phase changes only; the counter below would be read out on every repo. */}
            <p role="status" aria-live="polite" className="sr-only">{running ? phaseText(sync) : failed || emptyRun ? title : ''}</p>

            {running && (
                <div className="mt-8">
                    <p className="text-sm tabular-nums text-gray-900">{progressText(sync)}</p>
                    <div
                        role="progressbar" aria-label="Sync progress"
                        aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}
                        className="mt-3 h-1.5 overflow-hidden rounded-full bg-gray-200"
                    >
                        {determinate
                            ? <div className="h-full rounded-full bg-blue-600 transition-[width] duration-500 ease-out" style={{ width: `${percent}%` }} />
                            : <div className="first-sync-indeterminate h-full w-1/3 rounded-full bg-blue-600" />}
                    </div>
                </div>
            )}

            {!running && (
                <div className="mt-8 flex flex-wrap gap-3">
                    <Button onClick={start} className="h-11 gap-2 px-5 active:scale-100">
                        <RefreshCw size={16} aria-hidden="true" /> {failed ? 'Try again' : 'Sync now'}
                    </Button>
                    {(failed || emptyRun) && onOpenSettings && (
                        <Button variant="secondary" onClick={onOpenSettings} className="h-11 px-5 active:scale-100">Open Settings</Button>
                    )}
                </div>
            )}
        </section>
    );
}
