import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import toast from 'react-hot-toast';
import { FixWithPrModal } from '@/components/organisms/FixWithPrModal';
import { BulkActionBar } from '@/components/organisms/BulkActionBar';
import { RepoSignals } from '@/components/molecules/RepoSignals';
import { apiFetch } from '@/lib/api';

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const respond = (body, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) });
const check = { id: 'security', label: 'Security policy', path: 'SECURITY.md', missing: 2 };
const plan = {
    check: 'security', label: 'Security policy', path: 'SECURITY.md', branch: 'github-control/add-security', title: 'Add SECURITY.md',
    repos: [
        { repo: 'me/api', state: 'missing', content: 'Report at https://github.com/me/api/security' },
        { repo: 'me/new', state: null },
        { repo: 'me/web', state: 'passing' },
    ],
};

describe('FixWithPrModal', () => {
    let onClose;
    let onDone;

    beforeEach(() => {
        vi.clearAllMocks();
        onClose = vi.fn();
        onDone = vi.fn();
        apiFetch.mockImplementation((url) => (url === '/api/remediation/plan' ? respond(plan) : respond({ created: 1, skipped: 0, results: [] })));
    });

    const open = async (repos = ['me/api', 'me/new', 'me/web']) => {
        render(<FixWithPrModal check={check} repos={repos} onClose={onClose} onDone={onDone} />);
        await waitFor(() => expect(screen.getByText('me/api')).toBeInTheDocument());
    };

    it('shows the dry run: the repos to fix, the unknown ones unselected, and the file', async () => {
        await open();

        expect(apiFetch).toHaveBeenCalledWith('/api/remediation/plan', expect.objectContaining({
            method: 'POST', body: JSON.stringify({ check: 'security', repos: ['me/api', 'me/new', 'me/web'] }),
        }));
        expect(screen.getByLabelText('Select me/api')).toBeChecked();
        expect(screen.getByLabelText('Select me/new')).not.toBeChecked();
        expect(screen.getByText('never checked: verified before writing')).toBeInTheDocument();
        expect(screen.queryByText('me/web')).not.toBeInTheDocument();
        expect(screen.getByText('1 other repo: the file is there or the check does not apply.')).toBeInTheDocument();
        expect(screen.getByText('Report at https://github.com/me/api/security')).toBeInTheDocument();
    });

    it('opens the pull requests after confirming, and lists what happened', async () => {
        apiFetch.mockImplementation((url) => (url === '/api/remediation/plan' ? respond(plan) : respond({
            created: 1, skipped: 1,
            results: [
                { repo: 'me/api', created: true, number: 7, url: 'https://github.com/me/api/pull/7' },
                { repo: 'me/new', created: false, reason: 'present' },
            ],
        })));
        await open();
        fireEvent.click(screen.getByLabelText('Select me/new'));

        fireEvent.click(screen.getByText('Open 2 pull requests'));
        expect(apiFetch).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByText('Confirm: open 2 on GitHub'));

        await waitFor(() => expect(screen.getByText('#7')).toBeInTheDocument());
        expect(apiFetch).toHaveBeenLastCalledWith('/api/remediation/apply', expect.objectContaining({
            method: 'POST', body: JSON.stringify({ check: 'security', repos: ['me/api', 'me/new'] }),
        }));
        expect(screen.getByText(/the file is there now/)).toBeInTheDocument();
        expect(toast.success).toHaveBeenCalledWith('Opened 1 of 2 pull requests');
        expect(onDone).toHaveBeenCalled();
    });

    it('says why when there is nothing to prepare', async () => {
        apiFetch.mockReturnValue(respond({ error: 'No template for the check "codeowners".' }, false));
        render(<FixWithPrModal check={{ id: 'codeowners', label: 'CODEOWNERS', path: 'CODEOWNERS' }} repos={['me/api']} onClose={onClose} />);

        await waitFor(() => expect(screen.getByText('No template for the check "codeowners".')).toBeInTheDocument());
        expect(screen.getByText('Open 0 pull requests')).toBeDisabled();
    });

    it('shows the API error and stays open when opening fails', async () => {
        apiFetch.mockImplementation((url) => (url === '/api/remediation/plan' ? respond(plan) : respond({ error: 'Not an active repo here: me/api' }, false)));
        await open();

        fireEvent.click(screen.getByText('Open 1 pull request'));
        fireEvent.click(screen.getByText('Confirm: open 1 on GitHub'));

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Not an active repo here: me/api'));
        expect(onDone).not.toHaveBeenCalled();
        expect(screen.getByText('Open 1 pull request')).toBeInTheDocument();
    });
});

describe('where a fix is offered', () => {
    it('links a failing standards check that has a template, and only that one', () => {
        const onFix = vi.fn();
        const repo = {
            fullName: 'me/api',
            signals: {
                standards: {
                    passed: 0, total: 2,
                    checks: [
                        { key: 'security', label: 'Security policy', passed: false, applicable: true, hint: 'Add a SECURITY.md' },
                        { key: 'topics', label: 'Topics', passed: false, applicable: true, hint: 'Add topics' },
                    ],
                },
            },
        };
        render(<RepoSignals repo={repo} fixable={new Map([['security', check]])} onFix={onFix} />);

        const links = screen.getAllByText('Fix with PR');
        expect(links).toHaveLength(1);
        fireEvent.click(links[0]);
        expect(onFix).toHaveBeenCalledWith(check);
    });

    it('offers the fixable checks in the bulk bar', () => {
        const onFix = vi.fn();
        render(<BulkActionBar count={2} onArchive={vi.fn()} onSetPriority={vi.fn()} onAddToGroup={vi.fn()} onClear={vi.fn()} fixChecks={[check]} onFix={onFix} />);

        fireEvent.click(screen.getByText('Fix with PR'));
        fireEvent.click(screen.getByText('Security policy'));
        expect(onFix).toHaveBeenCalledWith(check);
    });

    it('hides the bulk action when no check can be fixed', () => {
        render(<BulkActionBar count={2} onArchive={vi.fn()} onSetPriority={vi.fn()} onAddToGroup={vi.fn()} onClear={vi.fn()} fixChecks={[]} onFix={vi.fn()} />);
        expect(screen.queryByText('Fix with PR')).not.toBeInTheDocument();
    });
});
