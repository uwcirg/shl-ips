<!--
  One recently imported dataset on the dashboard: a tile showing its source, when it was imported
  and how many records it has. Clicks are passed on, for opening the dataset.
-->
<script lang="ts">
  import DashboardActionButton from '$lib/components/dashboard/DashboardActionButton.svelte';
  import { describeImport, getSourceType, type SourceInfo, type SourceType } from '$lib/utils/dashboard';
  import type { ResourceCollection } from '$lib/utils/ResourceCollection';

  export let source: SourceInfo;
  // The dataset's records, counted live as they finish loading
  export let collection: ResourceCollection;
  // The name the dataset is shown under (see getSourceLabels)
  export let label: string;

  const ICONS: Record<SourceType, string> = {
    provider: 'hospital',
    insurance: 'umbrella',
    'care-planning': 'file-earmark-medical',
    'personal-notes': 'journal-text',
    other: 'file-earmark-arrow-up'
  };

  $: resources = collection.resources;
  $: recordCount = ($resources, collection.getResourceCount());
</script>

<DashboardActionButton
  on:click
  truncateTitle
  icon={ICONS[getSourceType(source)]}
  title={label}
  description={describeImport(source.lastUpdated, recordCount)}
/>
