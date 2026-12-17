/***
Filter state for a unit list (e.g. the data summary), and a pure function to apply it. Facets
combine with AND; selections within a facet combine with OR; an empty facet is no constraint.
Each page that wants filtering creates its own store, so filters are not shared between pages.

  const filters = createFilterStore();
  setContext('resourceFilters', filters);
  filters.toggleSource('Patient Authored Data');
  filters.setText('lisinopril');
  const visible = filterUnits(get(unitsStore), get(filters), { index: get(referenceIndex) });
***/

import { derived, writable } from 'svelte/store';
import type { UnitMap } from '$lib/stores/categorizedResources';
import { categoryTitle } from '$lib/stores/categorizedResources';
import { unitItems, type DisplayUnit } from '$lib/stores/displayUnits';
import type { ReferenceIndex } from '$lib/utils/referenceIndex';
import { getFriendlySourceNameBySource } from '$lib/utils/resourceCollectionUtils';
import { getResourceDateSpan, getSearchText, type DateSpan } from '$lib/utils/resourceSearch';
import { normalizeDateString } from '$lib/utils/util';

export interface FilterCriteria {
  sources: Set<string>;   // the names sources are shown under (see getSourceLabels)
  sections: Set<string>;  // category names
  dateFrom: string;       // YYYY-MM-DD, or '' for no lower bound
  dateTo: string;         // YYYY-MM-DD, or '' for no upper bound
  text: string;
}

export const emptyCriteria = (): FilterCriteria => ({
  sources: new Set(),
  sections: new Set(),
  dateFrom: '',
  dateTo: '',
  text: ''
});

// The /data/manage parameter that opens it showing only one dataset's data
export const DATASET_FILTER_PARAM = 'dataset';

// A link to /data/manage showing only the data of the dataset with the given key (see getDatasetKey)
export function datasetFilterHref(datasetKey: string): string {
  return `/data/manage?${DATASET_FILTER_PARAM}=${encodeURIComponent(datasetKey)}`;
}

// Filters other than text, i.e. those that live in a collapsible panel
export const panelFilterCount = (c: FilterCriteria) =>
  (c.sources.size > 0 ? 1 : 0) + (c.sections.size > 0 ? 1 : 0) + (c.dateFrom || c.dateTo ? 1 : 0);

export const isCriteriaActive = (c: FilterCriteria) => panelFilterCount(c) > 0 || c.text.trim() !== '';

// How long typing must pause before a search is applied
export const SEARCH_DEBOUNCE_MS = 250;

// `initial` sets filters to start with, such as a source picked on another page
export function createFilterStore(initial: Partial<FilterCriteria> = {}) {
  const store = writable<FilterCriteria>({ ...emptyCriteria(), ...initial });
  const toggle = (key: 'sources' | 'sections', value: string) =>
    store.update(c => {
      const next = new Set(c[key]);
      if (!next.delete(value)) next.add(value);
      return { ...c, [key]: next };
    });

  // Every update re-filters and re-renders the whole list, so keystrokes are queued and only the
  // last one in a burst is applied. Any direct change to the text cancels what is queued.
  let pendingText: ReturnType<typeof setTimeout> | undefined;
  const cancelPendingText = () => {
    clearTimeout(pendingText);
    pendingText = undefined;
  };
  const setText = (text: string) => {
    cancelPendingText();
    store.update(c => (c.text === text ? c : { ...c, text }));
  };

  return {
    subscribe: store.subscribe,
    isActive: derived(store, isCriteriaActive),
    toggleSource: (name: string) => toggle('sources', name),
    // Shows only the given sources
    setSources: (names: string[]) => store.update(c => ({ ...c, sources: new Set(names) })),
    toggleSection: (category: string) => toggle('sections', category),
    clearSources: () => store.update(c => ({ ...c, sources: new Set() })),
    clearSections: () => store.update(c => ({ ...c, sections: new Set() })),
    setDateRange: (dateFrom: string, dateTo: string) => store.update(c => ({ ...c, dateFrom, dateTo })),
    clearDates: () => store.update(c => ({ ...c, dateFrom: '', dateTo: '' })),
    setText,
    // For typing: applies the text once the user pauses. The input already shows what was typed,
    // so only the filtering waits.
    setTextDebounced: (text: string) => {
      cancelPendingText();
      pendingText = setTimeout(() => setText(text), SEARCH_DEBOUNCE_MS);
    },
    reset: () => {
      cancelPendingText();
      store.set(emptyCriteria());
    }
  };
}

export type ResourceFilterStore = ReturnType<typeof createFilterStore>;

export interface FilterOptions {
  index?: ReferenceIndex;  // lets text search include referenced resources
}

// The bounds are whole days, so the upper bound runs to the end of its day
function dateRange(c: FilterCriteria): DateSpan | undefined {
  if (!c.dateFrom && !c.dateTo) return undefined;
  const from = normalizeDateString(c.dateFrom);
  const to = normalizeDateString(c.dateTo);
  return {
    start: from ? from.date.getTime() : -Infinity,
    end: to ? to.date.getTime() + 24 * 60 * 60 * 1000 - 1 : Infinity
  };
}

// A unit is in range if any member overlaps it. Undated members never exclude a unit, and a unit
// with no dated member at all always shows (e.g. a Medication, which is only shown for context).
function unitInRange(unit: DisplayUnit, range: DateSpan): boolean {
  const spans = unitItems(unit)
    .map(item => getResourceDateSpan(item.rh.resource))
    .filter((span): span is DateSpan => span !== undefined);
  if (spans.length === 0) return true;
  return spans.some(span => span.end >= range.start && span.start <= range.end);
}

export function filterUnits(units: UnitMap, c: FilterCriteria, options: FilterOptions = {}): UnitMap {
  const terms = c.text.toLowerCase().split(/\s+/).filter(Boolean);
  const range = dateRange(c);
  const result: UnitMap = {};

  for (const [category, list] of Object.entries(units)) {
    if (c.sections.size > 0 && !c.sections.has(category)) continue;
    const title = categoryTitle(category).toLowerCase();

    const kept = list.filter(unit => {
      const items = unitItems(unit);
      const sourceNames = items.map(item => getFriendlySourceNameBySource(item.source));
      if (c.sources.size > 0 && !sourceNames.some(name => c.sources.has(name))) return false;
      if (range && !unitInRange(unit, range)) return false;
      if (terms.length > 0) {
        // Source and section are context rather than resource content, so they join the
        // haystack here instead of the per-resource search text
        const haystack = [
          title,
          ...sourceNames.map(name => name.toLowerCase()),
          ...items.map(item => getSearchText(item, options.index))
        ].join(' ');
        if (!terms.every(term => haystack.includes(term))) return false;
      }
      return true;
    });
    if (kept.length > 0) result[category] = kept;
  }
  return result;
}

// Building a resource's search text is the expensive part of the first search, and is cached from
// then on. This builds it ahead of time in idle slices so the first search doesn't pay for it all
// at once. Returns a function that cancels the remaining work (call it when the inputs change).
export function warmSearchText(units: UnitMap, options: FilterOptions = {}): () => void {
  const queue = Object.values(units).flatMap(list => list.flatMap(unitItems));
  const hasIdle = typeof requestIdleCallback !== 'undefined';
  let handle: number | undefined;
  let cancelled = false;
  let next = 0;

  const schedule = () => {
    handle = hasIdle
      ? requestIdleCallback(run, { timeout: 2000 })
      : (setTimeout(() => run(), 50) as unknown as number);
  };
  const run = (deadline?: IdleDeadline) => {
    if (cancelled) return;
    // Without idle deadlines, fall back to short fixed slices
    const end = performance.now() + 8;
    while (next < queue.length && (deadline ? deadline.timeRemaining() > 1 : performance.now() < end)) {
      getSearchText(queue[next++], options.index);
    }
    if (next < queue.length) schedule();
  };

  if (queue.length > 0) schedule();
  return () => {
    cancelled = true;
    if (handle === undefined) return;
    if (hasIdle) cancelIdleCallback(handle);
    else clearTimeout(handle);
  };
}
