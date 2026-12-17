<script lang="ts">
  import { getContext } from 'svelte';
  import { writable, derived } from 'svelte/store';
  import { get } from 'svelte/store';
  import { Button, Col, Icon, Offcanvas, Progress, Spinner, Row } from '@sveltestrap/sveltestrap';
  import type { ResourceCollection } from '$lib/utils/ResourceCollection';
  import { METHOD_NAMES } from '$lib/config/config';
  import { StateManager } from '$lib/utils/StateManager';
  import FHIRResourceList from '$lib/components/app/FHIRResourceList.svelte';
  import FHIRDataService from '$lib/utils/FHIRDataService';
  import DashboardActionButton from '$lib/components/dashboard/DashboardActionButton.svelte';

  export let dataset: { status: any, collection: ResourceCollection };
  export let isOpen = false;
  // Where to explore just this dataset's records; gives an "Explore this import" button at the top
  export let exploreHref: string | undefined = undefined;

  const fhirDataService: FHIRDataService = getContext('fhirDataService');
  let userResources = fhirDataService.userResources;
  let loading = fhirDataService.loading;

  let name = '';
  let date = '';
  
  let ocDataset: any;

  // Opens whenever the parent passes a dataset to show, the same one again included. This depends
  // only on `dataset`: userResources changes as the dataset's pages load in, and must not reopen it.
  $: if (dataset) open();

  // Follows the dataset in userResources, where it is replaced and updated as its pages load in
  $: if (dataset && $userResources) {
    let { category, method, source } = dataset.collection.getTags();
    ocDataset = $userResources?.[category]?.[method]?.[source];
    if (ocDataset) {
      describeDataset(ocDataset.collection);
    }
  }

  // The dataset's status, followed like the dataset itself
  $: status = ocDataset?.status as StateManager | undefined;
  $: datasetLoading = $status?.state === StateManager.State.LOADING;
  $: failed = $status?.state === StateManager.State.ERROR;
  // How far along loading is (0 to 1), once its first page is in
  $: progress = datasetLoading ? $status?.progress : undefined;
  // Until the first page is in, the dataset holds only its Patient, so there is nothing to list yet
  $: showList = !datasetLoading || progress !== undefined;
  // The loading bar under the header has a fixed height, like the header and footer, which the
  // scrolling list leaves room for while it shows
  const BAR_HEIGHT = 4;

  // Opens when given a dataset (again, even the same one), but not when the user's data changes:
  // that would reopen it after the user closed it, as other datasets load in the background
  $: open(dataset);

  function open(_dataset: typeof dataset) {
    if (_dataset && ocDataset) {
      isOpen = true;
    }
  }

  function describeDataset(collection: ResourceCollection) {
    let { method, sourceName } = collection.getTags();
    let methodName = METHOD_NAMES[method]?.name;

    let sourceString = sourceName ?? "Unknown source";
    let methodString = methodName ? ` (${methodName})` : "";
    name = `${sourceString}${methodString}`;
    date = new Date((get(collection.patient)).meta.lastUpdated).toLocaleString(undefined, {dateStyle: "medium"});
  }
  
  function toggle() {
    isOpen = !isOpen;
  }
</script>

<Offcanvas
  {isOpen}
  {toggle}
  scroll
  header={name}
  placement="end"
  title={name}
  style="display: flex; overflow-y:hidden; height: 100dvh; max-width: calc(2 * var(--bs-offcanvas-width)); width: 80dvw; min-width: var(--bs-offcanvas-width);"
>
  <!-- The offcanvas body fills the panel but doesn't scroll (the app turns that off for every
       offcanvas, in _common_styles.scss). So this column fills the body, and only the records
       between the date bar and the footer scroll. -->
  <div class="d-flex flex-column h-100">
    {#if exploreHref}
      <div class="mb-3">
        <DashboardActionButton
          href={exploreHref}
          on:click={() => (isOpen = false)}
          icon="search"
          title="Explore this import"
          description="Search, filter, and see trends from these records on your health data page."
        />
      </div>
    {/if}
    <div class="
        d-flex
        justify-content-between
        align-items-center
        flex-nowrap
        w-100
        p-2
        bg-light
        rounded-top
        border-top
        border-start
        border-end"
      style="height: 50px"
    >
      <div class="flex-shrink-0">
        {#if date} <!-- Updates the date if it changes after the offcanvas renders -->
          <!-- The date's icon shows how loading is going -->
          <span role="status" class="mx-1">
            {#if datasetLoading}
              <Spinner size="sm" color="secondary" /><span class="visually-hidden">Loading</span>
            {:else if failed}
              <Icon name="exclamation-triangle-fill" class="text-warning" title="Not all of this data could be loaded" /><span class="visually-hidden">Not all of this data could be loaded</span>
            {:else}
              <Icon name="calendar-check"/>
            {/if}
          </span>
          {date}
        {/if}
      </div>
      <div class="ms-3 flex-shrink-0">
        <Button
          size="sm"
          color="secondary"
          outline
          on:click={() => {
            const accordionButtons = document.querySelectorAll(`div.resource-content > h2.accordion-header > button.accordion-button.collapsed`);
            for (const accordionButton of Array.from(accordionButtons)) {
              accordionButton.click();
            }
          }}
        >
          Open All
        </Button>
        <Button
          size="sm"
          color="secondary"
          outline
          on:click={() => {
            const accordionButtons = document.querySelectorAll(`div.resource-content > h2.accordion-header > button.accordion-button:not(.collapsed)`);
            for (const accordionButton of Array.from(accordionButtons)) {
              accordionButton.click();
            }
          }}
        >
          Collapse All
        </Button>
      </div>
    </div>
    {#if ocDataset && isOpen && progress !== undefined}
      <!-- Out of the scrolling list, so it stays in view. Progress runs its value through parseInt,
           so give it a whole-number percentage. -->
      <Progress
        value={Math.round(progress * 100)}
        max={100}
        color="primary"
        class="rounded-0"
        style="height: {BAR_HEIGHT}px;"
        aria-label="Loading"
      />
    {/if}
    <div class="d-flex w-100" style="height: calc(100% - {ocDataset && isOpen && progress !== undefined ? 100 + BAR_HEIGHT : 100}px);">
      <Col class="d-flex pe-0 h-100 w-100" style="overflow: auto">
        {#if ocDataset && isOpen} <!-- Page freezes without this check -->
          {#if showList}
            <!-- While loading, the records so far are listed here, under the loading bar -->
            <div class="dataset-resource-list d-flex flex-column w-100">
              <!-- Rebuilt when the dataset's collection is replaced: on its first page, and at the end of a
                   reload. Keyed by id, since Svelte treats an object key as changed on every update. -->
              {#key ocDataset.collection.id}
                <FHIRResourceList
                  resourceCollection={ocDataset.collection}
                  loading={datasetLoading}
                  bind:submitting={$loading}
                  scroll={false}
                  on:status-update={ ({ detail }) => { /*updateStatus(detail)*/ } }
                  on:error={ ({ detail }) => { /*showError(detail)*/ } }
                />
              {/key}  
            </div>
          {:else}
            <div class="d-flex justify-content-center align-items-center w-100">
              <Spinner size="md" color="secondary" />
            </div>
          {/if}
        {/if}
      </Col>
    </div>
    {#if $$slots['action-button-start'] || $$slots['action-button-end']}
      <div class="flex-shrink-0 d-flex justify-content-between align-items-center gap-2 pt-3">
        <div><slot name="action-button-start" /></div>
        <div><slot name="action-button-end" /></div>
      </div>
    {/if}
  </div>
  <Row class="d-flex pe-0" style="height: 50px">
    <Col class="d-flex justify-content-start align-items-end" style="padding-top: 1rem">
      <!-- Actions get the dataset's current collection (it is replaced as the dataset loads in), and
           whether it is still loading, so they can wait until it is complete -->
      <slot name="action-button-start" loading={datasetLoading} collection={ocDataset?.collection} />
    </Col>
    <Col class="d-flex justify-content-end align-items-end" style="padding-top: 1rem">
      <slot name="action-button-end" loading={datasetLoading} collection={ocDataset?.collection} />
    </Col>
  </Row>
</Offcanvas>

<style>
  /* The list sits right under the header's rounded top, so its first section has square top corners */
  .dataset-resource-list :global(.accordion-item:first-of-type),
  .dataset-resource-list :global(.accordion-item:first-of-type > .accordion-header .accordion-button) {
    border-top-left-radius: 0;
    border-top-right-radius: 0;
  }
</style>