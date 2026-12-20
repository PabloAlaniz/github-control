import { describe, it, expect } from 'vitest';
import { groupRuntimes } from '@/lib/runtimes';

const runtime = (repo, name, release, extra = {}) => ({ repo, name, version: release ?? 'lts/*', source: 'x', release, eolDate: null, eol: null, ...extra });

describe('runtimes', () => {
    it('groups by runtime, then by release, oldest first', () => {
        const groups = groupRuntimes([
            runtime('me/c', 'python', '3.10'),
            runtime('me/b', 'node', '22', { eolDate: '2027-04-30', eol: false }),
            runtime('me/a', 'python', '3.9', { eolDate: '2025-10-31', eol: true }),
            runtime('me/z', 'node', '18', { eolDate: '2025-04-30', eol: true }),
            runtime('me/d', 'node', '18', { eolDate: '2025-04-30', eol: true }),
        ]);

        expect(groups.map(g => [g.name, g.repos, g.eolRepos])).toEqual([['node', 3, 2], ['python', 2, 1]]);
        expect(groups[0].releases.map(r => [r.release, r.eol, r.eolDate, r.declarations.map(d => d.repo)])).toEqual([
            ['18', true, '2025-04-30', ['me/d', 'me/z']],
            ['22', false, '2027-04-30', ['me/b']],
        ]);
        expect(groups[1].releases.map(r => r.release)).toEqual(['3.9', '3.10']);
    });

    it('puts the versions that could not be read last, together', () => {
        const [node] = groupRuntimes([runtime('me/a', 'node', null), runtime('me/b', 'node', '20'), runtime('me/c', 'node', null)]);
        expect(node.releases.map(r => [r.release, r.declarations.length])).toEqual([['20', 1], [null, 2]]);
    });

    it('keeps a release apart from the ranges that start at it: one says what runs, the others what is supported', () => {
        const [node] = groupRuntimes([
            runtime('me/a', 'node', '20', { supports: '20+', open: true, minEolDate: '2026-04-30', min_eol: true }),
            runtime('me/b', 'node', '20', { supports: '20', eolDate: '2026-04-30', eol: true }),
            runtime('me/c', 'node', '18', { supports: '18 - 22', eolDate: '2027-04-30', eol: false, minEolDate: '2025-04-30', min_eol: true }),
            runtime('me/d', 'node', '20', { supports: '20+', open: true, minEolDate: '2026-04-30', min_eol: true }),
            runtime('me/e', 'node', '20', { supports: '20 - 22', eolDate: '2027-04-30', eol: false }),
        ]);

        expect(node.releases.map(r => [r.supports, r.open, r.eol, r.minEol, r.declarations.map(d => d.repo)])).toEqual([
            ['18 - 22', false, false, true, ['me/c']],
            ['20', false, true, null, ['me/b']],
            ['20 - 22', false, false, null, ['me/e']],
            ['20+', true, null, true, ['me/a', 'me/d']],
        ]);
        // A minimum past its end of life is not a repo past its end of life.
        expect(node.eolRepos).toBe(1);
    });

    it('returns nothing for no runtimes', () => {
        expect(groupRuntimes([])).toEqual([]);
    });
});
