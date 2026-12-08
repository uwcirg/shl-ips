<script lang="ts">
  import { getContext } from 'svelte';
  import { get, type Writable } from 'svelte/store';
  import { Col, Row } from '@sveltestrap/sveltestrap';
  import { INSTANCE_CONFIG } from '$lib/config/instance_config';
  import type FHIRDataService from '$lib/utils/FHIRDataService';
  import { getDashboardLinks, type SourceInfo } from '$lib/utils/dashboard';
  import DashboardGreeting from '$lib/components/dashboard/DashboardGreeting.svelte';
  import NextStepsCard from '$lib/components/dashboard/NextStepsCard.svelte';
  import HealthDataCard from '$lib/components/dashboard/HealthDataCard.svelte';

  const fhirDataService: FHIRDataService = getContext('fhirDataService');
  const userResources = fhirDataService.userResources;
  const firstPassLoading = fhirDataService.firstPassLoading;
  const mode: Writable<string> = getContext('mode');

  // What the user has imported, and when each source was last imported
  $: sources = $userResources
    ? fhirDataService
        .getAllResourceCollections()
        .filter((collection) => get(collection.patient)?.meta)
        .map(
          (collection): SourceInfo => ({
            ...collection.getTags(),
            lastUpdated: get(collection.patient)?.meta?.lastUpdated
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

<Row class="mb-3">
  <Col>
    <NextStepsCard {links} {sources} sourcesLoading={$firstPassLoading} />
  </Col>
</Row>

<Row class="g-3 mb-3">
  <Col xs="12" lg="6">
    <HealthDataCard {links} {sources} sourcesLoading={$firstPassLoading} />
  </Col>
</Row>
