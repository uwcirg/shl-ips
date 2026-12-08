<script lang="ts">
  import { getContext } from 'svelte';
  import { get, type Writable } from 'svelte/store';
  import { Col, Row } from '@sveltestrap/sveltestrap';
  import { INSTANCE_CONFIG } from '$lib/config/instance_config';
  import type FHIRDataService from '$lib/utils/FHIRDataService';
  import type { ResourceCollection } from '$lib/utils/ResourceCollection';
  import { getDashboardLinks, type SourceInfo } from '$lib/utils/dashboard';
  import DashboardGreeting from '$lib/components/dashboard/DashboardGreeting.svelte';
  import DashboardNotices from '$lib/components/dashboard/DashboardNotices.svelte';
  import NextStepsCard from '$lib/components/dashboard/NextStepsCard.svelte';
  import RecentImportsCard from '$lib/components/dashboard/RecentImportsCard.svelte';
  import SummariesCard from '$lib/components/dashboard/SummariesCard.svelte';

  const fhirDataService: FHIRDataService = getContext('fhirDataService');
  const userResources = fhirDataService.userResources;
  const firstPassLoading = fhirDataService.firstPassLoading;
  const mode: Writable<string> = getContext('mode');

  // What the user has imported, and when each dataset was last imported
  $: sources = $userResources
    ? fhirDataService
        .getAllResourceCollections()
        .filter((collection) => get(collection.patient)?.meta)
        .map(
          (collection): SourceInfo & { collection: ResourceCollection } => ({
            ...collection.getTags(),
            lastUpdated: get(collection.patient)?.meta?.lastUpdated,
            collection
          })
        )
    : [];

  $: links = getDashboardLinks(INSTANCE_CONFIG.pages, $mode === 'advanced');
</script>

<svelte:head>
  <title>Dashboard - {INSTANCE_CONFIG.title}</title>
</svelte:head>

<Row class="mb-2">
  <Col>
    <DashboardGreeting />
  </Col>
</Row>

<Row>
  <Col>
    <DashboardNotices {links} {sources} sourcesLoading={$firstPassLoading} />
  </Col>
</Row>

<Row class="mb-3">
  <Col>
    <NextStepsCard {links} {sources} sourcesLoading={$firstPassLoading} />
  </Col>
</Row>

<Row class="g-3 mb-3">
  {#if links.records}
    <Col xs="12" lg="6">
      <RecentImportsCard {links} {sources} sourcesLoading={$firstPassLoading} />
    </Col>
  {/if}
  {#if links.summaries || links.share}
    <Col xs="12" lg="6">
      <SummariesCard {links} />
    </Col>
  {/if}
</Row>
