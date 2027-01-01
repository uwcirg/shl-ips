
<script lang="ts">
  import { createEventDispatcher, getContext } from 'svelte';
  import { derived, writable, type Readable, type Writable } from 'svelte/store';
  import {
    Accordion,
    AccordionItem,
    Badge,
    Button,
    Col,
    Row
  } from '@sveltestrap/sveltestrap';
  import type { BundleEntry } from 'fhir/r4';
  import { PLACEHOLDER_SYSTEM } from '$lib/config/config';
  import { ResourceHelper } from '$lib/utils/ResourceHelper.js';
  import type { ResourceCollection } from '$lib/utils/ResourceCollection.js';
  import { categoryTitle, createCategorizedStore, defaultResourceConfig, type ResourceInput, type CategorizedResource } from '$lib/stores/categorizedResources';
  import { unitKey, type DisplayUnit } from '$lib/stores/displayUnits';
  import UnitDisplay from '$lib/components/app/UnitDisplay.svelte';
  import { batchedWhile } from '$lib/stores/batchedWhile';
  import ResourceDetailOffcanvas from '$lib/components/app/ResourceDetailOffcanvas.svelte';
  import type { ResourceAnnotations } from '$lib/utils/resourceAnnotations';

  export let resourceCollection: ResourceCollection;
  export let scroll: boolean = true;
  export let submitting: boolean = false;
  export let sections: boolean | undefined = undefined;
  // Whether the collection is still loading in. While it is, changes are applied at most once per
  // BATCH_MS, so the list doesn't regroup and redraw with every page.
  export let loading = false;
  // Saves a resource's flag and note from its panel; without it they are only shown
  export let onSave: ((rh: ResourceHelper, annotations: ResourceAnnotations) => Promise<void>) | undefined = undefined;
  const BATCH_MS = 750;
  const loadingStore = writable(loading);
  $: loadingStore.set(loading);

  let mode: Writable<string> = getContext('mode');
  
  const statusDispatch = createEventDispatcher<{ 'status-update': string }>();
  const errorDispatch = createEventDispatcher<{ error: string }>();

  let reference: string;
  let selectedPatient = resourceCollection.selectedPatient;

  let resources = resourceCollection.resources;
  // Proxy for resourceCollection's resourcesByType to allow reactive updates
  let categorizerInput = derived(
    resources,
    ($resources) => {
      let input: ResourceInput = [];
      if ($resources) {
        let { sourceName } = resourceCollection.getTags();
        const isTestPatient = (rh: ResourceHelper) => 
          rh.resource.resourceType === 'Patient' && 
          rh.resource?.meta?.tag?.find(t => t.system === PLACEHOLDER_SYSTEM);
        let resources = Object.values($resources).filter(rh => !isTestPatient(rh));
        input.push({ source: sourceName, resources });
      }
      return input;
    }
  );
  
  const { store: categorizedResourceStore, sortUnits, unitsStore } = createCategorizedStore(
    batchedWhile(categorizerInput, loadingStore, BATCH_MS)
  );

  let patientStore: Record<string, CategorizedResource>;
  let patientBadgeColor: string = 'danger';
  let patientCount: number = 0;
  // The category Patient resources land in, as the default categorizer assigns it
  const PATIENT_CATEGORY = defaultResourceConfig['Patient']?.category ?? 'Patient';
  $: patientStore = $categorizedResourceStore?.[PATIENT_CATEGORY];
  $: patientCount = patientStore ? Object.keys(patientStore).length : 0;
  $: patientBadgeColor = patientCount > 1 ? 'danger' : 'secondary';

  // Categories the user has opened or closed, so updates (such as pages loading in) don't undo it.
  // Untouched categories start open when they have 3 units or fewer.
  let userOpen: Record<string, boolean> = {};

  const unitItems = (unit: DisplayUnit) => unit.kind === 'single' ? [unit.item] : unit.members;
  // Unique resources shown in a category; a resource can appear in several groups
  function categoryItems(units: DisplayUnit[]): CategorizedResource[] {
    const byId = new Map<string, CategorizedResource>();
    units.flatMap(unitItems).forEach(item => byId.set(item.rh.tempId, item));
    return [...byId.values()];
  }

  let details: ResourceDetailOffcanvas;
  const openDetails = (rh: ResourceHelper, entries: BundleEntry[]) => details.open(rh, entries);
</script>
<ResourceDetailOffcanvas bind:this={details} {onSave} />


{#if $categorizedResourceStore && $unitsStore}
  {@const allDataAsBundleEntries = Object.values($categorizedResourceStore).map(types => Object.values(types)).flat().map(cr => ({ resource: cr.rh.resource }))}
  {#if sections || sections === undefined && Object.keys($categorizedResourceStore).length > 1}
  <Accordion stayOpen class="w-100">
    {#each Object.keys($unitsStore) as category (category)}
      {#if $unitsStore[category].length > 0}
        {@const items = categoryItems($unitsStore[category])}
        {@const includedCount = items.filter((item) => item.rh.include).length}
        <AccordionItem
          class="resource-content {scroll ? 'scroll' : ''} resource-list-accordion"
          active={userOpen[category]}
          on:toggle={(event) => { userOpen[category] = event.detail; }}
        >
          <span slot="header">
            {categoryTitle(category)}
            <Badge
              class="mx-1"
              color={includedCount === items.length ? 'primary' : includedCount > 0 ? 'info' : 'secondary'}
            >
              {includedCount}
            </Badge>
          </span>
          {#each $unitsStore[category] as unit, index (unitKey(unit))}
            <Row class={index > 0 ? "border-top pt-2 mt-2" : ""} style="overflow: hidden">
              <Col class="overflow-auto justify-content-center align-items-center">
                <UnitDisplay {unit} entries={allDataAsBundleEntries} advanced={$mode === 'advanced'} onView={(rh) => openDetails(rh, allDataAsBundleEntries)} />
              </Col>
              <Col class="d-flex justify-content-end align-items-center" style="max-width: fit-content">
                {#if unit.kind === 'single'}
                  <Button
                    size="sm"
                    color="secondary"
                    outline
                    on:click={(event) => {
                      event.stopPropagation();
                      openDetails(unit.item.rh, allDataAsBundleEntries);
                    }}
                  >
                    View
                  </Button>
                {/if}
              </Col>
            </Row>
          {/each}
        </AccordionItem>
      {/if}
    {/each}
  </Accordion>
  {:else}
    <!-- All resources in one list, regardless of category -->
    {@const allResources = Object.values($unitsStore).flat().sort(sortUnits)}
    {#if allResources.length > 0}
      <div
        class="resource-content bg-body border rounded p-3 w-100"
        style={scroll ? 'overflow: auto; max-height: 65vh' : ''}
      >
        {#each allResources as unit, index (unitKey(unit))}
          <Row class={index > 0 ? "border-top pt-2 mt-2" : ""} style="overflow: hidden">
            <Col class="overflow-auto justify-content-center align-items-center">
              <UnitDisplay {unit} entries={allDataAsBundleEntries} advanced={$mode === 'advanced'} onView={(rh) => openDetails(rh, allDataAsBundleEntries)} />
            </Col>
            <Col class="d-flex justify-content-end align-items-center" style="max-width: fit-content">
              {#if unit.kind === 'single'}
                <Button
                  size="sm"
                  color="secondary"
                  outline
                  on:click={(event) => {
                    event.stopPropagation();
                    openDetails(unit.item.rh, allDataAsBundleEntries);
                  }}
                >
                  View
                </Button>
              {/if}
            </Col>
          </Row>
        {/each}
      </div>
    {/if}
  {/if}
{/if}

<style>
  :global(div.resource-list-accordion:not(:has(div.accordion-collapse.show)) > h2.accordion-header > button.accordion-button) {
    background-color: var(--bs-light) !important;
  }
  :global(div.resource-list-accordion:has(div.accordion-collapse.collapsing) > h2.accordion-header > button.accordion-button) {
    background-color: var(--bs-accordion-active-bg) !important;
  }
</style>