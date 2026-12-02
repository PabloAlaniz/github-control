import { describe, it, expect } from 'vitest';
import { aggregateBool, matchesHealthFilter, matchesPriorityFilter } from '../../src/lib/repoFilters';

describe('repoFilters', () => {
    describe('aggregateBool', () => {
        it('reads the repo field for a plain repo', () => {
            expect(aggregateBool({ hasCi: true }, 'hasCi')).toBe(true);
        });

        it('combines the apps of a monorepo', () => {
            const mono = (...values) => ({ isMonorepo: true, apps: values.map(v => ({ hasCi: v })) });
            expect(aggregateBool(mono(true, true), 'hasCi')).toBe(true);
            expect(aggregateBool(mono(true, false), 'hasCi')).toBe(false);
            expect(aggregateBool(mono(true, null), 'hasCi')).toBe(null);
        });
    });

    describe('matchesHealthFilter', () => {
        it('passes everything with "all" and unknown filters', () => {
            expect(matchesHealthFilter({}, 'all')).toBe(true);
            expect(matchesHealthFilter({}, 'nope')).toBe(true);
        });

        it('treats missing and unknown as "needs"', () => {
            expect(matchesHealthFilter({ hasCi: false }, 'needs-ci')).toBe(true);
            expect(matchesHealthFilter({ hasCi: null }, 'needs-ci')).toBe(true);
            expect(matchesHealthFilter({ hasCi: true }, 'needs-ci')).toBe(false);
            expect(matchesHealthFilter({ hasReadme: false }, 'needs-readme')).toBe(true);
            expect(matchesHealthFilter({ hasRoadmap: true }, 'needs-roadmap')).toBe(false);
        });

        it('handles unchecked, paused and deleted', () => {
            expect(matchesHealthFilter({ hasCi: null, hasTests: null, hasReadme: null }, 'unchecked')).toBe(true);
            expect(matchesHealthFilter({ hasCi: true, hasTests: null, hasReadme: null }, 'unchecked')).toBe(false);
            expect(matchesHealthFilter({ priority: 'paused' }, 'paused')).toBe(true);
            expect(matchesHealthFilter({ isDeleted: true }, 'deleted')).toBe(true);
        });

        it('delegates signal filters', () => {
            const alerts = { signals: { security: { bySeverity: { critical: 1, high: 0 } } } };
            expect(matchesHealthFilter(alerts, 'security-alerts')).toBe(true);
            expect(matchesHealthFilter({}, 'security-alerts')).toBe(false);
        });
    });

    describe('matchesPriorityFilter', () => {
        it('filters by priority, "none" meaning unset', () => {
            expect(matchesPriorityFilter({ priority: 'high' }, 'all')).toBe(true);
            expect(matchesPriorityFilter({ priority: 'high' }, 'high')).toBe(true);
            expect(matchesPriorityFilter({ priority: 'low' }, 'high')).toBe(false);
            expect(matchesPriorityFilter({ priority: null }, 'none')).toBe(true);
            expect(matchesPriorityFilter({ priority: 'low' }, 'none')).toBe(false);
        });
    });
});
