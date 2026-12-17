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

    it('returns nothing for no runtimes', () => {
        expect(groupRuntimes([])).toEqual([]);
    });
});
