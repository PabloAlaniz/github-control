import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import { cn } from '../../../lib/utils';
import {
    FilterPanelContext, isFilterPanelHidden, setFilterPanelHidden, subscribeFilterPanel,
} from '../../../lib/filterPanel';

const TOGGLE = 'items-center gap-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

/** Filters that are applied but out of sight must still be counted where the reader can see it. */
const named = (label, count) => (count > 0 ? `${label}, ${count} active` : undefined);

function ActiveCount({ value }) {
    if (!(value > 0)) return null;
    return (
        <span aria-hidden="true" className="rounded-full bg-blue-50 px-1.5 text-xs font-semibold leading-5 text-blue-700 tabular-nums">
            {value}
        </span>
    );
}

/**
 * A page inside the app shell: an optional side panel (filters, sections), a
 * header area (`stats`) and the content. The side panel is a column on wide
 * screens, which the reader can hide, and slides over the content on narrow
 * ones. `filterCount` is how many filters the panel has applied.
 */
export function DashboardLayout({
    sidebar,
    filterCount = 0,
    stats,
    children,
    className
}) {
    const [panelOpen, setPanelOpen] = useState(false);
    const hidden = useSyncExternalStore(subscribeFilterPanel, isFilterPanelHidden);
    const column = useRef(null);
    const showButton = useRef(null);
    // Hiding or showing the column removes the control that was pressed: focus follows to what took its place.
    const moveFocus = useRef(false);
    useEffect(() => {
        if (!moveFocus.current) return;
        moveFocus.current = false;
        (hidden ? showButton.current : column.current)?.focus();
    }, [hidden]);

    const columnControl = useMemo(() => ({
        hide: () => { moveFocus.current = true; setFilterPanelHidden(true); },
    }), []);
    const showColumn = () => { moveFocus.current = true; setFilterPanelHidden(false); };
    const overlayControl = useMemo(() => ({ hide: () => setPanelOpen(false) }), []);

    return (
        <div className={cn("relative flex h-full min-h-0 bg-gray-50", className)}>
            {sidebar && (
                <>
                    {!hidden && (
                        <aside
                            ref={column} id="filter-panel" tabIndex={-1} aria-label="Filters"
                            className="w-72 flex-shrink-0 hidden md:block focus:outline-none"
                        >
                            <FilterPanelContext.Provider value={columnControl}>{sidebar}</FilterPanelContext.Provider>
                        </aside>
                    )}
                    {panelOpen && (
                        <div className="absolute inset-0 z-30 flex md:hidden">
                            <aside className="w-72 max-w-[85vw] overflow-y-auto bg-white shadow-xl" aria-label="Filters">
                                <FilterPanelContext.Provider value={overlayControl}>{sidebar}</FilterPanelContext.Provider>
                            </aside>
                            <button type="button" aria-label="Close filters" className="flex-1 bg-black/40" onClick={() => setPanelOpen(false)} />
                        </div>
                    )}
                </>
            )}

            <main className="flex-1 flex flex-col overflow-hidden min-w-0">
                <div className="flex-1 overflow-y-auto p-4 md:p-8 space-y-6">
                    {sidebar && (
                        <button
                            type="button" onClick={() => setPanelOpen(!panelOpen)} aria-expanded={panelOpen}
                            aria-label={named('Filters', filterCount)}
                            className={cn(TOGGLE, 'inline-flex md:hidden')}
                        >
                            {panelOpen ? <X size={14} aria-hidden="true" /> : <SlidersHorizontal size={14} aria-hidden="true" />}
                            Filters
                            <ActiveCount value={filterCount} />
                        </button>
                    )}
                    {sidebar && hidden && (
                        <button
                            ref={showButton} type="button" onClick={showColumn} aria-expanded={false}
                            aria-label={named('Show filters', filterCount)}
                            className={cn(TOGGLE, 'hidden md:inline-flex')}
                        >
                            <SlidersHorizontal size={14} aria-hidden="true" />
                            Show filters
                            <ActiveCount value={filterCount} />
                        </button>
                    )}
                    {stats && (
                        <section className="animate-in slide-in-from-top-4 duration-500">
                            {stats}
                        </section>
                    )}

                    <section className="min-h-[500px] animate-in slide-in-from-top-8 duration-700 delay-100">
                        {children}
                    </section>
                </div>
            </main>
        </div>
    );
}
