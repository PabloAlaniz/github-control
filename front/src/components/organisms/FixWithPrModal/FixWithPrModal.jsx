import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { X, GitPullRequest, Loader2 } from 'lucide-react';
import { Button } from '../../atoms/Button';
import { Text } from '../../atoms/Text';
import { Checkbox } from '../../atoms/Checkbox';
import { apiFetch } from '../../../lib/api';

/** Most pull requests opened in one request (the API refuses more). */
const MAX_REPOS = 50;

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const REASONS = {
    present: 'the file is there now',
    not_applicable: 'the check does not apply',
    archived: 'archived',
    pr_open: 'a pull request is already open',
    branch_exists: 'the branch is left from an earlier pull request',
    empty: 'empty repository',
    gone: 'not found on GitHub',
    error: 'GitHub error',
};

/**
 * Fix a failing file check with one pull request per repo. Shows the dry run
 * first (which repos lack the file, by the last sync, and the file they would
 * get); opening the pull requests asks for confirmation, and the server checks
 * each repo on GitHub again before writing.
 */
export function FixWithPrModal({ check, repos, onClose, onDone }) {
    const [plan, setPlan] = useState(null);
    const [error, setError] = useState(null);
    const [selected, setSelected] = useState(new Set());
    const [confirming, setConfirming] = useState(false);
    const [applying, setApplying] = useState(false);
    const [results, setResults] = useState(null);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const res = await apiFetch('/api/remediation/plan', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ check: check.id, ...(repos && { repos }) }),
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Could not prepare the pull requests');
                if (cancelled) return;
                setPlan(data);
                setSelected(new Set(data.repos.filter(r => r.state === 'missing').slice(0, MAX_REPOS).map(r => r.repo)));
            } catch (err) {
                if (!cancelled) setError(err.message);
            }
        })();
        return () => { cancelled = true; };
    }, [check.id, repos]);

    const candidates = useMemo(() => (plan?.repos || []).filter(r => r.state === 'missing' || r.state === null), [plan]);
    const settled = (plan?.repos || []).length - candidates.length;
    const preview = useMemo(
        () => candidates.find(r => selected.has(r.repo) && r.content)?.content ?? candidates.find(r => r.content)?.content,
        [candidates, selected]
    );

    const toggle = (repo) => {
        setConfirming(false);
        setSelected(prev => {
            const next = new Set(prev);
            if (next.has(repo)) next.delete(repo);
            else if (next.size < MAX_REPOS) next.add(repo);
            return next;
        });
    };

    const handleApply = async () => {
        setApplying(true);
        try {
            const res = await apiFetch('/api/remediation/apply', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Actor-Name': 'user', 'X-Actor-Type': 'human' },
                body: JSON.stringify({ check: check.id, repos: [...selected] }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not open the pull requests');
            setResults(data.results);
            toast.success(`Opened ${data.created} of ${plural(selected.size, 'pull request')}`);
            onDone?.();
        } catch (err) {
            toast.error(err.message);
        } finally {
            setApplying(false);
            setConfirming(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" role="dialog" aria-modal="true" aria-label="Fix with a pull request">
            <div className="bg-white rounded-lg shadow-xl max-w-2xl w-full mx-4 max-h-[85vh] flex flex-col">
                <div className="flex items-center justify-between p-5 border-b border-gray-200">
                    <div className="flex items-center gap-3">
                        <GitPullRequest size={20} className="text-gray-600" />
                        <div>
                            <Text variant="h3">Fix with a pull request</Text>
                            <Text variant="muted" className="text-xs">
                                {check.label}: add <span className="font-mono">{plan?.path ?? check.path}</span>
                            </Text>
                        </div>
                    </div>
                    <Button variant="ghost" size="icon" onClick={onClose} className="text-gray-400 hover:text-gray-600 h-8 w-8" aria-label="Close">
                        <X size={20} />
                    </Button>
                </div>

                <div className="p-5 overflow-y-auto flex-1 space-y-4">
                    {error && <Text className="text-red-600 text-sm">{error}</Text>}
                    {!error && plan === null && <Text variant="muted">Preparing...</Text>}

                    {results ? (
                        <ul className="space-y-1.5 text-sm">
                            {results.map(r => (
                                <li key={r.repo} className="flex flex-wrap items-baseline gap-2">
                                    <span className={r.created ? 'text-green-600' : 'text-amber-600'}>{r.created ? 'opened' : 'skipped'}</span>
                                    <span className="font-mono text-gray-800 break-all">{r.repo}</span>
                                    {r.url && <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">#{r.number}</a>}
                                    {!r.created && <span className="text-gray-500">— {REASONS[r.reason] || r.reason}{r.error ? `: ${r.error}` : ''}</span>}
                                </li>
                            ))}
                        </ul>
                    ) : plan && (
                        <>
                            {candidates.length === 0 ? (
                                <Text variant="muted">
                                    {settled > 0 ? 'Every repo already has the file, or the check does not apply to it.' : 'No repos to fix.'}
                                </Text>
                            ) : (
                                <ul className="divide-y divide-gray-100">
                                    {candidates.map(r => (
                                        <li key={r.repo} className="py-2 flex items-center gap-3">
                                            <Checkbox checked={selected.has(r.repo)} onChange={() => toggle(r.repo)} aria-label={`Select ${r.repo}`} />
                                            <span className="font-mono text-sm text-gray-900 break-all">{r.repo}</span>
                                            {r.state === null && <span className="text-xs text-gray-500">never checked: verified before writing</span>}
                                        </li>
                                    ))}
                                </ul>
                            )}
                            {settled > 0 && candidates.length > 0 && (
                                <Text variant="muted" className="text-xs">{plural(settled, 'other repo')}: the file is there or the check does not apply.</Text>
                            )}
                            {preview && (
                                <div>
                                    <Text variant="small" className="font-medium text-gray-700 mb-1">
                                        <span className="font-mono">{plan.path}</span> on the branch <span className="font-mono">{plan.branch}</span>
                                    </Text>
                                    <pre className="text-xs bg-gray-50 border border-gray-200 rounded p-3 overflow-x-auto max-h-56 whitespace-pre-wrap">{preview}</pre>
                                    <Text variant="muted" className="text-xs mt-1">From <span className="font-mono">templates.{plan.check}</span> in the policy; variables are filled in per repo.</Text>
                                </div>
                            )}
                        </>
                    )}
                </div>

                <div className="flex items-center justify-between gap-3 p-5 border-t border-gray-200">
                    <Text variant="muted" className="text-xs">
                        {results ? 'The new pull requests are in the inbox.' : `One pull request per repo, ${MAX_REPOS} at most. Nothing is merged.`}
                    </Text>
                    <div className="flex items-center gap-2">
                        <Button variant="ghost" onClick={onClose}>{results ? 'Close' : 'Cancel'}</Button>
                        {!results && (
                            confirming ? (
                                <Button onClick={handleApply} disabled={applying} className="gap-2">
                                    {applying && <Loader2 size={14} className="animate-spin" />}
                                    Confirm: open {selected.size} on GitHub
                                </Button>
                            ) : (
                                <Button onClick={() => setConfirming(true)} disabled={selected.size === 0} variant="outline">
                                    Open {plural(selected.size, 'pull request')}
                                </Button>
                            )
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
