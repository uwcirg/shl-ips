<!--
  "Your recent imports": the datasets the user imported most recently, each opening a panel listing
  its records, with buttons to review all of the user's data or import more.
-->
<script lang="ts">
  import { getContext } from 'svelte';
  import { readable, type Readable } from 'svelte/store';
  import { Button, Card, CardBody, CardFooter } from '@sveltestrap/sveltestrap';
  import DatasetOffcanvas from '$lib/components/app/DatasetOffcanvas.svelte';
  import RecentImportTile from '$lib/components/dashboard/RecentImportTile.svelte';
  import { getRecentImports, type DashboardLinks, type SourceInfo } from '$lib/utils/dashboard';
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

  $: recentImports = getRecentImports(sources, COUNT);

  // The dataset shown in the panel, as the panel expects it
  let openDataset: { status: any; collection: ResourceCollection } | undefined;
  let isOpen = false;
  function open(source: SourceInfo) {
    openDataset = $userResources?.[source.category]?.[source.method]?.[source.source];
  }
  $: exploreHref = openDataset
    ? datasetFilterHref(getDatasetKey(openDataset.collection.getTags()))
    : undefined;
</script>

{#if openDataset}
  <DatasetOffcanvas bind:isOpen dataset={openDataset} {exploreHref} />
{/if}


<Card class="h-100">
  <CardBody>
    <div class="d-flex align-items-baseline justify-content-between gap-2 mb-3">
      <h5 class="card-title mb-0">Your recent imports</h5>
      {#if links.records}
        <a href={links.records} class="small flex-shrink-0">View all</a>
      {/if}
    </div>
    {#if recentImports.length}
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
      <p class="placeholder-glow mb-0">
        <span class="placeholder col-12 placeholder-lg rounded-3" aria-hidden="true"></span>
        <span class="visually-hidden">Loading your records</span>
      </p>
    {:else}
      <p class="text-body-secondary mb-0">
        You haven't imported any records yet. Records you bring in from your healthcare
        providers, health plan, or files will show up here.
      </p>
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
