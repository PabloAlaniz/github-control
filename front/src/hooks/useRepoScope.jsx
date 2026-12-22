import React, { useEffect, useMemo } from 'react';
import { SidebarPanel } from '../components/organisms/SidebarPanel';
import { SavedViews } from '../components/molecules/SavedViews';
import { useGithubData } from '.';
import { useRepoFilters } from './useRepoFilters';
import { useSavedViews } from './useSavedViews';
import { isInboxView } from '../lib/inbox';
import { cycleGroups, EMPTY_GROUP_FILTER } from '../lib/groupFilter';
import {
    countActiveFilters, DEFAULT_VIEW_STATE, parseViewState, serializeViewState, writeViewQueryToUrl,
} from '../lib/viewState';

/**
 * The repos a page covers, chosen with the same filters as the dashboard: for
 * the pages that add up figures over repos (metrics, growth, dependencies).
 * The filters live in the URL, so a view can be shared, saved, and carried
 * from one of these pages to the next.
 *
 * Returns the panel to hand to the layout, how many filters it has applied,
 * and `repoFilter`: the full names to ask the API about, or undefined when
 * there is no repo list (none synced, or it failed to load) and the page
 * covers every repo.
 */
export function useRepoScope() {
    const {
        repos, groups, loading: reposLoading, fetchAll, createGroup, deleteGroup, addRepoToGroup,
    } = useGithubData();
    const {
        repoFilters, setRepoFilters, healthFilter, setHealthFilter, priorityFilter, setPriorityFilter,
        applyFilters, baseRepos, visibleRepos, languages, uncheckedHealthCount,
    } = useRepoFilters(repos);
    useEffect(() => { fetchAll(); }, [fetchAll]);

    const viewQuery = useMemo(
        () => serializeViewState({ tab: 'default', repoFilters, healthFilter, priorityFilter }),
        [repoFilters, healthFilter, priorityFilter],
    );
    useEffect(() => { writeViewQueryToUrl(viewQuery); }, [viewQuery]);
    const { views: savedViews, saveView, deleteView } = useSavedViews();

    // A stable key, so a new array with the same repos does not refetch.
    const repoKey = useMemo(() => visibleRepos.map((r) => r.fullName).sort().join('\n'), [visibleRepos]);
    const repoFilter = useMemo(
        () => (repos.length === 0 ? undefined : (repoKey ? repoKey.split('\n') : [])),
        [repos.length, repoKey],
    );

    const sidebar = (
        <SidebarPanel
            activeTab="default"
            repoFilters={repoFilters}
            onRepoFilterChange={setRepoFilters}
            healthFilter={healthFilter}
            onHealthFilterChange={(e) => setHealthFilter(e.target.value)}
            priorityFilter={priorityFilter}
            onPriorityFilterChange={(e) => setPriorityFilter(e.target.value)}
            languages={languages}
            uncheckedHealthCount={uncheckedHealthCount}
            groups={groups}
            repos={baseRepos}
            groupFilter={repoFilters.groups}
            onCycleGroup={(value) => setRepoFilters((prev) => ({ ...prev, groups: cycleGroups(prev.groups, value) }))}
            onResetGroups={() => setRepoFilters((prev) => ({ ...prev, groups: EMPTY_GROUP_FILTER }))}
            onCreateGroup={createGroup}
            onDeleteGroup={deleteGroup}
            onAddToGroup={addRepoToGroup}
            views={(
                <SavedViews
                    views={savedViews.filter((view) => !isInboxView(view))}
                    currentQuery={viewQuery}
                    onApply={(view) => applyFilters(parseViewState(view.query))}
                    onSave={saveView}
                    onDelete={deleteView}
                    onReset={() => applyFilters(DEFAULT_VIEW_STATE)}
                />
            )}
        />
    );

    return {
        repos, reposLoading, repoFilter, sidebar, filterCount: countActiveFilters(viewQuery),
        /** "12 of 40 repos in the current filter", or '' when the page covers every repo. */
        scopeNote: repoFilter ? `${repoFilter.length} of ${repos.length} repos in the current filter` : '',
    };
}
