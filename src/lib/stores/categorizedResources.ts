/***
// Custom categorization, default sort
createCategorizedStore(input, {
  categorize: (r) => r.resourceType, // flat by type instead of grouped
});

// Custom sort, default categorization
createCategorizedStore(input, {
  sort: (a, b) => a.id.localeCompare(b.id),
});

// Compose from exported primitives with a tweak
createCategorizedStore(input, {
  config: myConfig,
  sort: (a, b) => defaultSort(a, b, myConfig, { order: 'asc' }),
});

// Handle resource rendering (use ResourceDisplay.svelte):
{#if value.renderInfo.mode === 'component'}
  <svelte:component
    this={value.renderInfo.component}
    content={{ resource: value.rh.resource, entries: ... }}
  />
{:else if value.renderInfo.mode === 'text'}
  {@html value.rh.resource.text.div}
{:else}
  {value.rh.tempId}
{/if}
***/

import type { ComponentType } from 'svelte';
import { type Readable, derived, get } from 'svelte/store';
import type { Resource } from 'fhir/r4';
import type { ResourceHelper } from '$lib/utils/ResourceHelper';
import { RESOURCE_CONFIG as defaultResourceConfig, RESOURCE_TYPE_FALLBACK_KEY, type CategoryRule } from '$lib/config/resource_config';
import { getFHIRDateAndPrecision } from '$lib/utils/util';
import { ReferenceIndex } from '$lib/utils/referenceIndex';
import { buildDisplayUnits, defaultGroupers, type DisplayUnit, type Grouper } from '$lib/stores/displayUnits';
import type { ResourceCollection } from '$lib/utils/ResourceCollection';
import { getDatasetKey } from '$lib/utils/resourceCollectionUtils';
import { PLACEHOLDER_SYSTEM } from '$lib/config/config';

export type ResourceInput = Array<{ source: string, resources: ResourceHelper[] }>;

/**
 * The input for createCategorizedStore from the user's datasets: each dataset's resources, under
 * the name its source is shown under (sourceLabels, from getSourceLabels, keyed by dataset key).
 * Placeholder Patients, made for sources that had no Patient of their own, are left out.
 */
export function buildResourceInput(collections: ResourceCollection[], sourceLabels: Map<string, string>): ResourceInput {
  return collections.map((collection) => {
    const tags = collection.getTags();
    const resources = Object.values(get(collection.resources)).filter(rh =>
      !(rh.resource.resourceType === 'Patient' &&
        rh.resource?.meta?.tag?.find(t => t.system === PLACEHOLDER_SYSTEM))
    );
    return { source: sourceLabels.get(getDatasetKey(tags)) ?? tags.sourceName, resources };
  });
}

// Returning undefined leaves a resource out of the units shown to the user: it gets no row of its
// own, but still takes part in grouping and reference lookups (e.g. a resource that is only
// there to be referenced). Such resources sit under UNCATEGORIZED in `store`.
export type CategorizeFn = (resource: Resource, resourceConfig: ResourceConfig) => string | undefined;
export const UNCATEGORIZED = '\u0000uncategorized';
export type SortFn = (a: Resource, b: Resource) => number;
export type ResourceConfig = typeof defaultResourceConfig;

export interface CategorizedStoreOptions {
  config?: ResourceConfig;
  categorize?: CategorizeFn;
  sort?: SortFn;
  groupers?: Grouper[];
}

export type RenderMode = 'component' | 'text' | 'raw';
export type CategoryName = string;
export type ResourceHelperId = string;

export interface ResourceRenderInfo {
  mode: RenderMode;
  component?: ComponentType;  // set if mode === 'component'
}

export interface CategorizedResource {
  source: string;
  rh: ResourceHelper;
  renderInfo: ResourceRenderInfo;  // pre-computed at derivation time
}

export type CategoryMap = Record<CategoryName, Record<ResourceHelperId, CategorizedResource>>;
export type UnitMap = Record<CategoryName, DisplayUnit[]>;

// Returns both the store and a bound getRenderInfo
export function createCategorizedStore(
  input: Readable<ResourceInput>,
  options: CategorizedStoreOptions = {}):
  {
    store: Readable<CategoryMap>,
    referenceIndex: Readable<ReferenceIndex>,
    unitsStore: Readable<UnitMap>,
    getRenderInfo: (resource: Resource) => ResourceRenderInfo
    sortResources: (a: CategorizedResource, b: CategorizedResource) => number
    sortUnits: (a: DisplayUnit, b: DisplayUnit) => number
  } {
  const config = options.config ?? defaultResourceConfig;
  const categorize = options.categorize ?? defaultCategorize;
  const sort = options.sort ?? ((a, b) => defaultSort(a, b, config));
  const groupers = options.groupers ?? defaultGroupers;

  const store = derived(input, ($input) => {
    // categorization + sorting using injected fns
    // { source: string, rh: ResourceHelper }[]
    const categories: CategoryMap = {};
    $input.forEach(({ source, resources }: { source: string, resources: ResourceHelper[] }) => {
      resources.forEach(rh => {
        let type = categorize(rh.resource, config) ?? UNCATEGORIZED;
        if (!(type in categories)) {
          categories[type] = {};
        }
        categories[type][rh.tempId] = { source, rh, renderInfo: getResourceRenderInfo(rh.resource, config, categorize) };
      });
    });
    return categories;
  });
  // Built once per input change, shared by groupers and templates instead of per-row lookups
  const referenceIndex = derived(input, ($input) => new ReferenceIndex($input));
  const getRenderInfo = (resource: Resource) => getResourceRenderInfo(resource, config, categorize);
  const sortResources = (a: CategorizedResource, b: CategorizedResource) => sort(a.rh.resource, b.rh.resource);

  // A unit sorts (and is categorized) by its primary resource: the single resource, or for a group
  // its anchor if it has one, else its first member once the members are sorted. Resources the
  // categorizer leaves out are skipped, so a group is still placed by a resource that has a category.
  const categoryOf = (item: CategorizedResource) => categorize(item.rh.resource, config);
  const primaryOf = (unit: DisplayUnit): CategorizedResource => {
    if (unit.kind === 'single') return unit.item;
    const candidates = unit.anchor ? [unit.anchor, ...unit.members] : unit.members;
    return candidates.find(candidate => categoryOf(candidate) !== undefined) ?? candidates[0];
  };
  const sortUnits = (a: DisplayUnit, b: DisplayUnit) => sortResources(primaryOf(a), primaryOf(b));

  // Group across all categories, then bucket each unit by its primary resource's category
  const unitsStore = derived([store, referenceIndex], ([$store, $index]) => {
    const items = Object.values($store).flatMap(category => Object.values(category));
    const units = buildDisplayUnits(items, $index, groupers);
    units.forEach(unit => {
      if (unit.kind === 'group') unit.members.sort(sortResources);
    });
    const unitMap: UnitMap = {};
    units.forEach(unit => {
      const category = categoryOf(primaryOf(unit));
      if (category === undefined) return;
      (unitMap[category] ??= []).push(unit);
    });
    Object.values(unitMap).forEach(list => list.sort(sortUnits));
    return unitMap;
  });

  return { store, referenceIndex, unitsStore, getRenderInfo, sortResources, sortUnits };
}

// Exported so callers can compose their own sort/categorize fns from these primitives
// Default: categorize by the first matching resourceConfig.categoryRules entry, else
// resourceConfig.category, else resourceType
export function defaultCategorize(resource: Resource, resourceConfig: ResourceConfig): string {
  const entry = resourceConfig[resource.resourceType];
  const rule = entry?.categoryRules?.find((r: CategoryRule) => r.match(resource));
  let type = rule?.category ?? entry?.category;
  if (!type) {
    type = resource.resourceType;
  }
  return type;
}

export function defaultSort(a: Resource, b: Resource, config: ResourceConfig, options?: { order: 'asc' | 'desc' }): number {
  return resourceSort(a, b, config, options?.order ?? 'desc');
}
export { defaultResourceConfig }; // exported as a building block, not an implicit global

// Words whose plural is irregular or the same as the singular
const IRREGULAR_PLURALS: Record<string, string> = {
  Person: 'People',
  Evidence: 'Evidence',
  Knowledge: 'Knowledge',
  Media: 'Media',
};

function pluralize(word: string): string {
  if (word in IRREGULAR_PLURALS) return IRREGULAR_PLURALS[word];
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/i.test(word)) return `${word}es`;
  return `${word}s`;
}

// Display title for a resource type: words split apart and the last one pluralized,
// e.g. FamilyMemberHistory -> Family Member Histories
export function resourceTypeTitle(resourceType: string): string {
  const words = resourceType.replace(/([a-z\d])([A-Z])/g, '$1 $2').split(' ');
  words[words.length - 1] = pluralize(words[words.length - 1]);
  return words.join(' ');
}

// Display title for a category: as is when it is a configured category name, else
// treated as a resource type
export const categoryTitle = (category: string) =>
  Object.values(defaultResourceConfig).find(
    (cr) => cr.category === category || cr.categoryRules?.some((rule: { category: string }) => rule.category === category)
  ) ? category : resourceTypeTitle(category);

export function getResourceRenderInfo(
  resource: Resource,
  config: ResourceConfig,
  categorize: CategorizeFn = defaultCategorize
): ResourceRenderInfo {
  const key = resource.resourceType;  // same lookup the store uses
  const entry = config[key] ?? config[RESOURCE_TYPE_FALLBACK_KEY];
  const renderInfo: ResourceRenderInfo = {
    mode: 'component'
  };
  if (entry?.component) {
    renderInfo.component = entry.component;
  } else if (resource.text?.div) {
    renderInfo.mode = 'text';
  } else {
    renderInfo.mode = 'raw';
  }
  return renderInfo;
}

function lastUpdatedSort(a, b) {
  let aDate = a?.meta?.lastUpdated;
  let bDate = b?.meta?.lastUpdated;
  if (aDate && !bDate) return 1;
  if (bDate && !aDate) return -1;
  if (!aDate && !bDate) return 0;
  return (new Date(aDate).getTime() - new Date(bDate).getTime());
};

function getResourceSortDate(resource: Resource, fieldsOrPrefixes: string[] = []): {date: Date, precision: number} | null {
  // const birthdate = get(resourceCollection.patient)?.birthDate;
  for (const field of fieldsOrPrefixes) {
    // const val = getFHIRDateAndPrecision(resource, field, birthdate);
    const val = getFHIRDateAndPrecision(resource, field);
    if (val) return val;
  }
  return null;
}

function resourceSort(a: Resource, b: Resource, config: ResourceConfig, order: 'asc' | 'desc' = 'desc') {
  let orderFactor = order === 'asc' ? 1 : -1;
  
  let aVal = getResourceSortDate(a, config[a.resourceType]?.sortFields ?? []);
  let bVal = getResourceSortDate(b, config[b.resourceType]?.sortFields ?? []);
  if (aVal && !bVal) return 1 * orderFactor;
  if (bVal && !aVal) return -1 * orderFactor;
  if (!aVal && !bVal) return lastUpdatedSort(a, b) * orderFactor;
  let val = aVal.date.getTime() - bVal.date.getTime();
  if (val === 0) val = bVal.precision - aVal.precision;
  return val * orderFactor;
}