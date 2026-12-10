<!--
  "Your imported data": an overview of the data the user has brought in, with buttons to review
  all of it or import more. Its "Recent imports" section lists the datasets imported most recently,
  each opening a panel listing its records.
-->
<script lang="ts">
  import { getContext } from 'svelte';
  import { readable, type Readable } from 'svelte/store';
  import { Button, Card, CardBody, CardFooter, Icon } from '@sveltestrap/sveltestrap';
  import DatasetOffcanvas from '$lib/components/app/DatasetOffcanvas.svelte';
  import LoadingDots from '$lib/components/dashboard/LoadingDots.svelte';
  import RecentImportTile from '$lib/components/dashboard/RecentImportTile.svelte';
  import { getImportFormHref, getRecentImports, type DashboardLinks, type SourceInfo } from '$lib/utils/dashboard';
  import { reportError } from '$lib/utils/reportError';
  import type { ToastStore } from '$lib/stores/toast';
  import { getDatasetKey } from '$lib/utils/resourceCollectionUtils';
  import { datasetFilterHref } from '$lib/stores/resourceFilters';
  import type FHIRDataService from '$lib/utils/FHIRDataService';
  import type { ResourceCollection } from '$lib/utils/ResourceCollection';

  // How many imports to show
  const COUNT = 3;

  export let links: DashboardLinks;
  // The user's datasets, each with its collection of records
  export let sources: Array<SourceInfo & { collection: ResourceCollection }>;
  // While the user's data is still loading, it isn't known what they have imported
  export let sourcesLoading: boolean;

  const sourceLabels: Readable<Map<string, string>> =
    getContext('sourceLabels') ?? readable(new Map());

  const fhirDataService: FHIRDataService = getContext('fhirDataService');
  const userResources = fhirDataService.userResources;
  const toast: ToastStore = getContext('toast');

  $: recentImports = getRecentImports(sources, COUNT);

  // The dataset shown in the panel, as the panel expects it
  let openDataset: { status: any; collection: ResourceCollection } | undefined;
  let isOpen = false;
  function open(source: SourceInfo) {
    openDataset = $userResources?.[source.category]?.[source.method]?.[source.source];
  }
  $: openTags = openDataset?.collection.getTags();
  $: exploreHref = openTags ? datasetFilterHref(getDatasetKey(openTags)) : undefined;
  // The form for importing from the same place again, if this instance offers one
  $: updateHref = openTags ? getImportFormHref(openTags, links) : undefined;

  async function deleteOpenDataset() {
    if (!openTags) return;
    const { category, method, source } = openTags;
    const label = $sourceLabels.get(getDatasetKey(openTags)) ?? openTags.sourceName;
    isOpen = false;
    try {
      await fhirDataService.deleteDataset(category, method, source);
      toast.add({ message: `Successfully deleted ${label ?? `data from ${source}`}`, type: 'success' });
    } catch (err) {
      reportError(err);
    }
  }
</script>

{#if openDataset}
  <DatasetOffcanvas bind:isOpen dataset={openDataset} {exploreHref}>
    <svelte:fragment slot="action-button-start">
      {#if updateHref}
        <Button size="sm" outline color="secondary" href={updateHref} on:click={() => (isOpen = false)}>
          <Icon name="arrow-repeat" /> Update
        </Button>
      {/if}
    </svelte:fragment>
    <Button slot="action-button-end" size="sm" outline color="danger" on:click={deleteOpenDataset}>
      <Icon name="trash" /> Delete
    </Button>
  </DatasetOffcanvas>
{/if}


<Card class="h-100">
  <CardBody class="d-flex flex-column">
    <div class="d-flex align-items-baseline justify-content-between gap-2 mb-3">
      <h5 class="mb-0">Your imported data</h5>
      {#if links.records}
        <a href={links.records} class="small flex-shrink-0">View all</a>
      {/if}
    </div>
    {#if recentImports.length}
      <p class="small text-body-secondary mb-2">Recent imports</p>
      <div class="d-flex flex-column gap-2">
        {#each recentImports as source (getDatasetKey(source))}
          <RecentImportTile
            {source}
            collection={source.collection}
            label={$sourceLabels.get(getDatasetKey(source)) ?? source.sourceName}
            status={$userResources?.[source.category]?.[source.method]?.[source.source]?.status}
            on:click={() => open(source)}
          />
        {/each}
      </div>
    {:else if sourcesLoading}
      <div class="d-flex justify-content-center py-4 text-body-secondary">
        <LoadingDots size={0.75} label="Loading your records" />
      </div>
    {:else}
      <div
        class="flex-grow-1 d-flex flex-column align-items-center justify-content-center border border-2 border-dashed rounded-5 text-center p-4"
      >
        <Icon name="hospital" class="display-1 text-body-tertiary opacity-50 mb-2" />
        <p class="text-body-secondary" style="max-width: 40rem" class:mb-0={!links.provider}>
          You haven't imported any records yet. Records you bring in from your healthcare
          providers, health plan, or files will show up here.
        </p>
        {#if links.provider}
          <Button color="primary" href={links.provider}>Find your provider</Button>
        {/if}
      </div>
    {/if}
  </CardBody>
  {#if links.records || links.addData}
    <CardFooter class="d-flex flex-wrap gap-2 justify-content-end">
      {#if links.records}
        <Button color="primary" outline href={links.records}>Review your health data</Button>
      {/if}
      {#if links.addData}
        <Button color="primary" href={links.addData}>Import new data</Button>
      {/if}
    </CardFooter>
  {/if}
</Card>
