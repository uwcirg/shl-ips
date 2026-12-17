<script lang="ts">
  import { download } from '$lib/utils/util.js';
  import { createEventDispatcher, getContext, onDestroy } from 'svelte';
  import { type Writable } from 'svelte/store';
  import {
    Button,
    ButtonGroup,
    Col,
    Icon,
    Offcanvas,
    Row
  } from '@sveltestrap/sveltestrap';
  import { ResourceHelper } from '$lib/utils/ResourceHelper.js';
  import CategoryView from '$lib/components/app/CategoryView.svelte';
  import {getFriendlySourceNameBySource} from '$lib/utils/resourceCollectionUtils';
  import { createCategorizedStore, categoryTitle, type UnitMap } from '$lib/stores/categorizedResources';
  import { isUtilityResourceType } from '$lib/config/resource_config';
  import { unitItems, unitKey, type DisplayUnit } from '$lib/stores/displayUnits';
  import type { ReferenceIndex } from '$lib/utils/referenceIndex';
  import { createFilterStore, filterUnits, warmSearchText, type ResourceFilterStore } from '$lib/stores/resourceFilters';
  import UnitDisplay from '$lib/components/app/UnitDisplay.svelte';
  import StickyFilters from '$lib/components/app/StickyFilters.svelte';
  import SectionNav, { type SectionNavItem } from '$lib/components/layout/SectionNav.svelte';
  import { derived, readable, type Readable } from 'svelte/store';
  import { slide } from 'svelte/transition';
  import type FHIRDataService from '$lib/utils/FHIRDataService';
  import { batchedWhile } from '$lib/stores/batchedWhile';
  import LoadingBar from '$lib/components/app/LoadingBar.svelte';
  import ListSkeleton from '$lib/components/app/ListSkeleton.svelte';
  import { goto } from '$app/navigation';

  let colorMap = getContext<Writable<Map<string, string>>>('colorMap');
  
  export let categorizedStore: ReturnType<typeof createCategorizedStore> = getContext('categorizedStore');
  // Units (single resources or groups) are already grouped and sorted by the store
  // While datasets are still loading in, new data is applied in batches so the list doesn't
  // reshuffle with every dataset. The loading bar below follows the loads themselves, unbatched.
  const BATCH_MS = 750;
  const reduceMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const fhirDataService: FHIRDataService | undefined = getContext('fhirDataService');
  const syncing = fhirDataService?.syncing ?? readable(false);
  const syncProgress = fhirDataService?.syncProgress ?? readable({ total: 0, done: 0, inProgress: 0 });
  const unitsStore = fhirDataService
    ? batchedWhile(categorizedStore.unitsStore, syncing, BATCH_MS)
    : categorizedStore.unitsStore;
  const referenceIndex = categorizedStore.referenceIndex;

  // Entries a category's templates resolve references against: its own resources plus everything
  // they reference, which can sit in another category (a CarePlan's Conditions)
  function categoryEntries(units: DisplayUnit[], index: ReferenceIndex | undefined) {
    const resources = new Map<string, ResourceHelper>();
    for (const item of units.flatMap(unitItems)) {
      resources.set(item.rh.tempId, item.rh);
      for (const target of index?.referencesOf(item.rh.tempId) ?? []) {
        resources.set(target.rh.tempId, target.rh);
      }
    }
    return [...resources.values()].map((rh) => ({ resource: rh.resource }));
  }

  // Pages without filtering get a store nothing writes to, which filters nothing
  const contextFilters: ResourceFilterStore | undefined = getContext('resourceFilters');
  export let filters: ResourceFilterStore = contextFilters ?? createFilterStore();
  const filtersActive = filters.isActive;

  let mode: Writable<string> = getContext('mode');

  export let summary = false;
  export let categories: string[] = [];
  // Float the compact filters once the main filter bar has scrolled away. Without a filter
  // context there is nothing to float.
  export let stickyFilters = !!contextFilters;
  let filtersStuck = false;

  // Build the search text in idle time so the first search isn't slow. Restarts as data loads.
  let cancelWarm: (() => void) | undefined;
  $: {
    cancelWarm?.();
    cancelWarm = contextFilters ? warmSearchText($unitsStore, { index: $referenceIndex }) : undefined;
  }
  onDestroy(() => cancelWarm?.());

  // A Claim that an ExplanationOfBenefit points at is superseded by it: the EoB repeats the claim's
  // services and adds what was paid
  const isSupersededClaim = (rh: ResourceHelper, index: ReferenceIndex | undefined) =>
    rh.resource.resourceType === 'Claim' && (index?.referencedBy(rh.tempId, 'ExplanationOfBenefit').length ?? 0) > 0;

  // Utility resources (Practitioner, Organization, ...) and superseded Claims are not listed on
  // their own except in advanced mode. Resources inside a group still show, as part of it.
  const withoutHiddenResources = (units: DisplayUnit[], advanced: boolean, index: ReferenceIndex | undefined) =>
    advanced
      ? units
      : units.filter((unit) => unit.kind !== 'single' || !(
          isUtilityResourceType(unit.item.rh.resource.resourceType) || isSupersededClaim(unit.item.rh, index)
        ));

  let categoryDataToDisplay: Readable<UnitMap> = derived(
    [unitsStore, categorizedStore.referenceIndex, filters, mode],
    ([$unitsStore, $referenceIndex, $filters, $mode]) => {
      const advanced = $mode === 'advanced';
      const filtered = filterUnits($unitsStore, $filters, { index: $referenceIndex });
      let result: UnitMap = {};
      const add = (category: string) => {
        const units = withoutHiddenResources(filtered[category] ?? [], advanced, $referenceIndex);
        if (units.length > 0) result[category] = units;
      };
      if (categories.length === 0) {
        // No categories prop: show all categories, alphabetical by name
        Object.keys(filtered)
          .sort((a, b) => a.localeCompare(b))
          .forEach(add);
        return result;
      }
      // Passed categories prop: keep the order the parent provided
      categories.forEach(add);
      return result;
    }
  );

  // Categories that have something to show, in display order
  $: shownCategories = Object.keys($categoryDataToDisplay ?? {}).filter(
    (category) => $categoryDataToDisplay[category]?.length > 0
  );

  // Each category's title element, for the section nav to scroll to
  let titleEls: Record<string, HTMLElement | undefined> = {};
  $: navSections = shownCategories.map((category): SectionNavItem => ({
    title: categoryTitle(category),
    element: titleEls[category],
    count: $categoryDataToDisplay[category]?.length
  }));

  // Friendly names come from a memo that fills in as collections load, in step with colorMap.
  // Callers pass $colorMap so rows recompute when it changes instead of keeping a stale raw name.
  const unitSourceNames = (unit: DisplayUnit, _colorMap?: Map<string, string>) => [
    ...new Set(unitItems(unit).map(item => getFriendlySourceNameBySource(item.source)))
  ];
  const NEUTRAL_COLOR = '#6c757d';
  const colorOf = (name: string, colors: Map<string, string>) => colors.get(name) ?? NEUTRAL_COLOR;
  // Vertical bar split evenly between the sources a unit draws from
  function sourceGradient(names: string[], colors: Map<string, string>) {
    const step = 100 / names.length;
    const stops = names.map((name, i) => `${colorOf(name, colors)} ${i * step}% ${(i + 1) * step}%`);
    return `linear-gradient(to bottom, ${stops.join(', ')})`;
  }
  export let submitting: boolean = false;
  
  const statusDispatch = createEventDispatcher<{ 'status-update': string }>();
  const errorDispatch = createEventDispatcher<{ error: string }>();

  let json = '';
  let resourceType = '';
  let isOpen = false;
  function setJson(rh: ResourceHelper) {
    json = JSON.stringify(rh.resource, null, 2);
    resourceType = rh.resource.resourceType;
    isOpen = true;
  }
  function toggle() {
    isOpen = !isOpen;
  }
</script>
<Offcanvas
  {isOpen}
  {toggle}
  scroll={false}
  header={resourceType + ' JSON'}
  placement="end"
  title={resourceType + ' JSON'}
  style="display: flex;  overflow-y:hidden; height: 100dvh; width: fit-content; max-width: 80dvw; min-width: var(--bs-offcanvas-width);"
>
  <Row class="d-flex" style="height: 100%">
    <Row class="d-flex pe-0" style="height:calc(100% - 50px)">
      <Col class="d-flex pe-0" style="height:100%">
        <div class="d-flex pe-0 pb-0 code-container w-100">
          <pre class="code"><code>{json}</code></pre>
        </div>
      </Col>
    </Row>
    <Row class="d-flex pe-0" style="height:50px">
      <Col class="d-flex justify-content-start align-items-end" style="padding-top: 1rem">
        <ButtonGroup>
          <Button size="sm" color="primary" on:click={() => navigator.clipboard.writeText(json)}
            ><Icon name="clipboard" /> Copy</Button
          >
          <Button
            size="sm"
            outline
            color="secondary"
            on:click={() => download(resourceType + '.json', json)}
          >
            <Icon name="download" /> Download
          </Button>
        </ButtonGroup>
      </Col>
    </Row>
  </Row>
</Offcanvas>


{#if $syncProgress.total > 0 && $syncProgress.done < $syncProgress.total}
  <!-- Slides in and out so the list below eases down and up instead of jumping. The spacing is
       padding inside the sliding wrapper, since a margin on it would not animate with it. -->
  <div transition:slide={{ duration: reduceMotion ? 0 : 300 }}>
    <LoadingBar
      class="pb-3"
      done={$syncProgress.done}
      total={$syncProgress.total}
      progress={$syncProgress.done + $syncProgress.inProgress}
    />
  </div>
{/if}

{#if $categoryDataToDisplay && Object.keys($categoryDataToDisplay).length > 0}
  <!-- One block spanning the whole list, so the filters' sticky anchor stays put until the list ends -->
  <div>
  {#if stickyFilters}
    <StickyFilters {filters} {categorizedStore} showSections={categories.length === 0} withNav={shownCategories.length > 1} bind:stuck={filtersStuck} />
  {/if}
  <div class="category-layout" class:with-nav={shownCategories.length > 1}>
  {#if shownCategories.length > 0}
    <SectionNav sections={navSections} label="Categories" inset={filtersStuck} revealed={!stickyFilters || filtersStuck} />
  {/if}
  <div class="category-list">
  <!-- Keyed by category: categories can appear in the middle of the list as data loads, and an
       unkeyed block would reuse instances, leaving the title element bound under the wrong key -->
  {#each Object.keys($categoryDataToDisplay) as category (category)}
    {#if $categoryDataToDisplay[category] && $categoryDataToDisplay[category].length > 0}
      {@const units = $categoryDataToDisplay[category]}
      <!-- Filtering shows every match in every section, so only truncate when unfiltered -->
      {@const truncate = summary && !$filtersActive}
      {@const unitsToDisplay = truncate ? units.slice(0, 5) : units}
      <!-- Entries come from the unfiltered units so references still resolve -->
      {@const valuesAsBundleEntries = categoryEntries($unitsStore[category] ?? units, $referenceIndex)}
      {@const totalOthers = units.length - unitsToDisplay.length}
      <div id={`${category}`}></div>
      <CategoryView
        class="mb-4"
        title={categoryTitle(category)}
        bind:titleElement={titleEls[category]}
        seeAllFn={truncate ? () => goto(`/data/manage/${category}`) : undefined}
      >
        <div slot="resources">
          {#each unitsToDisplay as unit, index (unitKey(unit))}
            {@const sourceNames = unitSourceNames(unit, $colorMap)}
            {@const sourceName = sourceNames[0]}
            <Row class={(index > 0 ? "border-top pt-2 mt-2" : "") + " source-row"} style="overflow-x: clip; position: relative; flex-wrap: wrap;">
              <div
                class="ps-2 pe-4 tooltip-host d-flex"
                style="max-width: 0px; align-self: stretch;"
                style:--tooltip-color={colorOf(sourceName, $colorMap)}
              >
                <!-- A flex item, so it stretches to the row's height without relying on percentage heights -->
                <div
                  class="source-bar rounded"
                  style:background={sourceNames.length > 1 ? sourceGradient(sourceNames, $colorMap) : colorOf(sourceName, $colorMap)}
                ></div>
              </div>
              <Col class="ps-0 resource-content overflow-auto justify-content-center align-items-center">
                <UnitDisplay {unit} entries={valuesAsBundleEntries} advanced={$mode === 'advanced'} onView={setJson} />
              </Col>
              <Col class="d-flex justify-content-end align-items-center" style="max-width: fit-content">
                {#if $mode === 'advanced' && unit.kind === 'single'}
                  <Button
                    size="sm"
                    color="secondary"
                    outline
                    on:click={(event) => {
                      event.stopPropagation();
                      setJson(unit.item.rh)
                    }}
                  >
                    View
                  </Button>
                {/if}
              </Col>
              <Row class="ps-2 ms-0 pt-1">
                {#each sourceNames as name}
                  <div class="source-label" style:--tooltip-color={colorOf(name, $colorMap)}>
                    From {name}
                  </div>
                {/each}
              </Row>
            </Row>
          {/each}
          {#if totalOthers > 0}
            <Row class={"border-top px-2 pt-3 mt-2 source-row"} style="overflow-x: clip; position: relative; flex-wrap: wrap;">
              <Button class="w-100 py-2" style="--bs-btn-border-color: var(--bs-border-color);" outline size="sm" color="secondary" on:click={() => goto(`/data/manage/${category}`)}>
                See all {units.length} <Icon name="chevron-right" />
              </Button>
            </Row>
          {/if}
        </div>
      </CategoryView>
    {/if}
  {/each}
  </div>
  </div>
  </div>
{:else if $syncing}
  <ListSkeleton showNav={categories.length === 0} />
{:else if $filtersActive}
  <div class="text-center text-secondary py-4">
    <p class="mb-2">No data matches the current filters.</p>
    <Button size="sm" color="secondary" outline on:click={filters.reset}>Clear filters</Button>
  </div>
{/if}

<style>
  .category-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1.5rem;
  }
    /* The SectionNav column; the nav itself is shown from md up */
  @media (min-width: 768px) {
    .category-layout.with-nav {
      grid-template-columns: var(--section-nav-width, 14.5rem) minmax(0, 1fr);
    }
  }
  .category-list {
    min-width: 0;
  }

  :global(div.resource-list-accordion:not(:has(div.accordion-collapse.show)) > h2.accordion-header > button.accordion-button) {
    background-color: var(--bs-light) !important;
  }
  :global(div.resource-list-accordion:has(div.accordion-collapse.collapsing) > h2.accordion-header > button.accordion-button) {
    background-color: var(--bs-accordion-active-bg) !important;
  }

  .source-bar {
    flex: 0 0 0.4rem;
    width: 0.4rem;
    align-self: stretch;
    min-height: 1rem;
  }

  .source-label {
    flex-basis: 100%;
    font-size: 0.75rem;
    color: #fff;
    background: var(--tooltip-color, #333);
    border-radius: 4px;
    padding: 0;
    max-height: 0;
    overflow: hidden;
    opacity: 0;
    transition: max-height 0.15s, padding 0.15s, opacity 0.15s;
    white-space: nowrap;
    flex-basis: 100%;
    align-self: flex-start;
    max-width: fit-content;
  }
  
  :global(.source-row:has(.tooltip-host:hover)) .source-label {
    max-height: 2rem;
    padding: 0.25rem 0.5rem;
    opacity: 1;
  }
  
  :global(.source-row) {
    transition: padding-bottom 0.15s;
  }
</style>
