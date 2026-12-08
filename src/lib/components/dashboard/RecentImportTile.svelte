<!--
  One recently imported dataset on the dashboard: a tile showing its source, when it was imported
  and how many records it has. Clicks are passed on, for opening the dataset.
-->
<script lang="ts">
  import DashboardActionButton from '$lib/components/dashboard/DashboardActionButton.svelte';
  import { describeImport, getSourceType, type SourceInfo, type SourceType } from '$lib/utils/dashboard';
  import type { ResourceCollection } from '$lib/utils/ResourceCollection';
  import { StateManager } from '$lib/utils/StateManager';

  export let source: SourceInfo;
  // The dataset's records, counted live as they finish loading
  export let collection: ResourceCollection;
  // The name the dataset is shown under (see getSourceLabels)
  export let label: string;
  // The dataset's loading status. Until it has fully loaded in, the dataset holds only its
  // Patient, so its record count isn't shown: three dots pulse in its place. If it couldn't be
  // loaded, there's no count at all.
  export let status: StateManager | undefined = undefined;

  const ICONS: Record<SourceType, string> = {
    provider: 'hospital',
    insurance: 'umbrella',
    'care-planning': 'file-earmark-medical',
    'personal-notes': 'journal-text',
    other: 'file-earmark-arrow-up'
  };

  $: resources = collection.resources;
  $: recordCount = ($resources, collection.getResourceCount());
  $: loading = $status?.state === StateManager.State.LOADING;
  $: failed = $status?.state === StateManager.State.ERROR;
  $: description = describeImport(source.lastUpdated, loading || failed ? undefined : recordCount);
</script>

<DashboardActionButton
  on:click
  truncateTitle
  icon={ICONS[getSourceType(source)]}
  title={label}
>
  <svelte:fragment slot="description">
    {description}{#if loading}<span
        class="d-inline-flex ms-2 gap-1 align-middle opacity-50"
        role="status"
      >
        <!-- Bootstrap's growing spinner, shrunk to a dot; each starts a little after the last -->
        {#each [0, 1, 2] as i}
          <span
            class="spinner-grow"
            style="--bs-spinner-width: 0.3rem; --bs-spinner-height: 0.3rem; --bs-spinner-animation-speed: 1.2s; animation-delay: {i * 0.2}s;"
            aria-hidden="true"
          ></span>
        {/each}
        <span class="visually-hidden">Loading records</span>
      </span>
    {/if}
  </svelte:fragment>
</DashboardActionButton>
