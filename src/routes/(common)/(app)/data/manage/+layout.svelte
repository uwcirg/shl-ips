<!-- src/routes/manage/+layout.svelte -->
<script lang="ts">
  import { getContext, onDestroy, onMount, setContext, tick } from 'svelte';
  import { derived, get, type Readable } from 'svelte/store';
  import { goto } from '$app/navigation';
  import { page } from '$app/stores';
  import FHIRDataService from '$lib/utils/FHIRDataService';
  import { buildResourceInput, createCategorizedStore } from '$lib/stores/categorizedResources';
  import { DATASET_FILTER_PARAM, createFilterStore } from '$lib/stores/resourceFilters';

  let fhirDataService: FHIRDataService = getContext('fhirDataService');
  let userResources = fhirDataService.userResources;
  // The name each dataset's source is shown under, by dataset key (from the (app) layout)
  const sourceLabels: Readable<Map<string, string>> = getContext('sourceLabels');

  const allResourceCollections = derived(
    userResources,
    () => fhirDataService.getAllResourceCollections()
  );

  const categorizerInput = derived(
    [allResourceCollections, sourceLabels],
    ([$allResourceCollections, $sourceLabels]) => buildResourceInput($allResourceCollections ?? [], $sourceLabels)
  );

  const categorizedStore = createCategorizedStore(categorizerInput);
  setContext('categorizedStore', categorizedStore);
  const filters = createFilterStore();
  setContext('resourceFilters', filters);

  // A link can open this page showing only one dataset's data: ?dataset=<dataset key> (see
  // datasetFilterHref). The dataset's source is picked once it has loaded. If it never turns up
  // (deleted since, say), everything is shown.
  const datasetKey = $page.url.searchParams.get(DATASET_FILTER_PARAM);
  let stopWaiting = () => {};
  if (datasetKey) {
    let done = false;
    let unsubscribe = () => {};
    stopWaiting = () => {
      done = true;
      unsubscribe();
    };
    const select = (label: string | undefined) => {
      if (label) filters.setSources([label]);
      stopWaiting();
    };
    unsubscribe = derived(
      [sourceLabels, fhirDataService.firstPassLoading],
      (values) => values
    ).subscribe(async ([$sourceLabels, $loading]) => {
      if (done) return;
      const label = $sourceLabels.get(datasetKey);
      if (label) {
        select(label);
      } else if (!$loading) {
        // The labels are worked out as the data comes in, a moment after loading finishes
        await tick();
        if (!done) select(get(sourceLabels).get(datasetKey));
      }
    });
    // Already found while subscribing, before `unsubscribe` was set
    if (done) unsubscribe();
  }

  onMount(() => {
    if (datasetKey) {
      // Take the parameter out of the address, so a reload or a later visit shows everything
      const url = new URL($page.url);
      url.searchParams.delete(DATASET_FILTER_PARAM);
      goto(`${url.pathname}${url.search}${url.hash}`, { replaceState: true, noScroll: true, keepFocus: true });
    }
  });
  onDestroy(() => stopWaiting());
</script>

<slot />
