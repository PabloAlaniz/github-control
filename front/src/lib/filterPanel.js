/**
 * The side panel of filters can be hidden to give the page its full width.
 * The choice is kept in localStorage and holds for every page that has one.
 */
import { createContext } from 'react';

const STORAGE_KEY = 'filter-panel';

const listeners = new Set();

export function isFilterPanelHidden() {
    try {
        return localStorage.getItem(STORAGE_KEY) === 'hidden';
    } catch {
        return false;
    }
}

export function setFilterPanelHidden(hidden) {
    try {
        if (hidden) localStorage.setItem(STORAGE_KEY, 'hidden');
        else localStorage.removeItem(STORAGE_KEY);
    } catch {
        // Private mode: the choice lasts until the page is left.
    }
    listeners.forEach((listener) => listener());
}

export function subscribeFilterPanel(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** What the layout hands to the panel it holds: `{ hide }`, or null outside a layout. */
export const FilterPanelContext = createContext(null);
