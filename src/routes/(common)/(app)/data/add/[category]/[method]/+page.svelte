<script lang="ts">
  import { Badge, Button, Card, CardBody, Col, DropdownItem,
  DropdownMenu, Icon, Row } from '@sveltestrap/sveltestrap';
  import type { SOFAuthEvent, ResourceRetrieveEvent } from '$lib/utils/types';
  import { page } from '$app/stores';
  import { goto } from '$app/navigation';
  import { writable, type Writable } from 'svelte/store';
  import { getContext, onDestroy, onMount } from 'svelte';
  import FormLoadingState from '$lib/components/app/FormLoadingState.svelte';
  import DatasetStatusLoader from '$lib/components/app/DatasetStatusLoader.svelte';
  import DatasetView from '$lib/components/app/DatasetView.svelte';
  import FHIRDataService, { type PreparedImport } from '$lib/utils/FHIRDataService';
  import type { ResourceCollection } from '$lib/utils/ResourceCollection';
  import { INSTANCE_CONFIG } from '$lib/config/instance_config';
  import { randomStringWithEntropy } from '$lib/utils/util';
  import type { ToastStore } from '$lib/stores/toast';
  import DatasetOffcanvas from '$lib/components/app/DatasetOffcanvas.svelte';
  import ImportConfirmationModal from '$lib/components/app/ImportConfirmationModal.svelte';
  import { StateManager } from '$lib/utils/StateManager';
  
  export let data;
  let {category, method, categoryIndex, methodIndex} = data;
  let sections = INSTANCE_CONFIG.pages.data.sections;
  let form = sections[categoryIndex].forms[methodIndex];

  const toast: ToastStore = getContext('toast');
  
  const hash = randomStringWithEntropy();
  const idSuffix = `${category}-${method}-${hash}`;

  const fhirDataService: FHIRDataService = getContext('fhirDataService');
  const userResources = fhirDataService.userResources;
  const firstPassLoading = fhirDataService.firstPassLoading;
  const datasetsLoading = fhirDataService.datasetsLoading(category, method);
  // An editable form is pre-filled from its one dataset, so load that ahead of the others. Other
  // pages leave loading alone.
  if (form?.editable) {
    onDestroy(fhirDataService.prioritizeDatasets(category, method));
  }
  // Until the first pass shows which datasets exist, nothing is known. After that, an editable
  // form waits only for its own dataset (if there is one); unrelated datasets loading don't matter.
  let waiting: boolean;
  $: waiting = $firstPassLoading || (!!form?.editable && $datasetsLoading);
  const masterPatient = fhirDataService.masterPatient;

  let datasets;
  $: datasets = $userResources?.[category]?.[method]
    ? fhirDataService.getDatasets(category, method)
    : [];

  let resourceResult: ResourceRetrieveEvent;
  let fetchError: string;
  let successMessage: boolean;

  let formData: Writable<any | null> = writable(null);
  $: if (form && $userResources?.[category]?.[method]) {
    updateFormDataIfApplicable(form.method);
  }

  function setFormData(data: ResourceCollection | undefined) {
    if (data) {
      $formData = data;
    }
  }
  function updateFormDataIfApplicable(method: string) {
    if (!form.editable) {
      return;
    }
    let collectionsForMethod = fhirDataService.getAllResourceCollections().filter(collection => collection.getTags().method === method);
    setFormData(collectionsForMethod.length === 1 ? collectionsForMethod[0] : undefined);
  }

  onMount(() => {
    window.scrollTo({top: 1, behavior: 'instant'})
  });

  function preAuthRedirectHandler(details: SOFAuthEvent|undefined) {
    let url = $page.url.href.split('#')[0];
    sessionStorage.setItem('URL', url);
  }
  async function revertPreAuth(details: SOFAuthEvent|undefined) {
    sessionStorage.removeItem('URL');
  }

  let processing = false;
  let pendingImport: PreparedImport | undefined;

  // Normalize the import and hold it for user confirmation before uploading
  async function handleNewResources(details: ResourceRetrieveEvent) {
    try {
      processing = true;
      resourceResult = details;
      if (resourceResult.resources?.length) {
        pendingImport = await fhirDataService.prepareImport(resourceResult);
      }
    } catch (e) {
      console.log('Failed', e);
      fetchError = "Error preparing IPS";
    } finally {
      processing = false;
    }
  }

  function cancelImport() {
    pendingImport = undefined;
  }

  async function confirmImport(prepared: PreparedImport) {
    try {
      processing = true;
      await fhirDataService.addOrReplaceDataset(prepared.dataset, prepared);
      pendingImport = undefined;
      showSuccessMessage(prepared.dataset.sourceName);
    } catch (e) {
      console.log('Failed', e);
      pendingImport = undefined;
      fetchError = "Error preparing IPS";
    } finally {
      processing = false;
    }
  }

  function updateDataset(collection: ResourceCollection) {
    const elementTop = document.getElementById(`form-${idSuffix}`)?.getBoundingClientRect().top;
    const offset = 72;
    window.scrollTo({top: (elementTop ?? 0) - offset-10, behavior: 'smooth'});
  }

  async function deleteDataset(category: string, method: string, source: string, sourceName?: string) {
    try {
      await fhirDataService.deleteDataset(category, method, source);
      updateFormDataIfApplicable(method);
      toast.add({
        message: `Successfully deleted ${sourceName ?? `data from ${source}`}`,
        type: 'success'
      });
    } catch (err) {
      reportError(err);
    }
  }

  async function showSuccessMessage(source?: string) {
    toast.add({
      message: `Successfully saved data${source ? ` from ${source}` : ''}`,
      type: 'success'
    });
    successMessage = true;
    setTimeout(() => {
      successMessage = false;
    }, 1000);
  }

  let isOpen = false;
  let dataset: { status: StateManager, collection: ResourceCollection };
  function showDataset(ds: { status: StateManager, collection: ResourceCollection }) {
    dataset = ds;
  }

</script>

<ImportConfirmationModal
  prepared={pendingImport}
  {processing}
  on:confirm={ ({ detail }) => confirmImport(detail) }
  on:cancel={ cancelImport }
/>

<DatasetOffcanvas
  bind:isOpen={isOpen}
  {dataset}
>
  <Button
    slot="action-button-start"
    let:loading
    size="sm"
    disabled={loading}
    outline
    color="secondary"
    on:click={() => { isOpen = false; updateDataset(dataset.collection) }}
  >
    <Icon name="arrow-repeat" /> Update
  </Button>
  <Button
    slot="action-button-end"
    let:loading
    size="sm"
    disabled={loading}
    outline
    color="danger"
    on:click={() => {
      isOpen = false;
      let {category, method, source} = dataset.collection.getTags();
      deleteDataset(category, method, source);
    }}
  >
    <Icon name="trash" /> Delete
  </Button>
</DatasetOffcanvas>

{#if !form}
  Loading...
{:else if form.component}
  <Row id={`back-button-${idSuffix}`} class="mb-3">
    <Col>
      <Button size="sm" color="secondary" outline on:click={() => goto(`/data#${category}`)}><Icon name="chevron-left" /> Back to menu</Button>
    </Col>
  </Row>
  <h4>{form.title ?? form.tabTitle}</h4>
  <Card id={`form-${idSuffix}`}>
    <CardBody>
      <Row class="mb-3">
        <Col>
          {#if form.description}
            <p class="text-secondary mb-0"><em>{@html form.description}</em></p>
          {/if}
        </Col>
      </Row>
      <FormLoadingState
        active={waiting}
        label={$firstPassLoading ? 'Loading your data...' : 'Loading your saved information...'}
        detail={$firstPassLoading ? '' : "You can edit this form as soon as it has loaded."}
      >
      <svelte:component
        this={form.component}
        formData={$formData}
        processing={processing}
        on:sof-auth-init={ async ({ detail }) => { preAuthRedirectHandler(detail) } }
        on:sof-auth-fail={ async ({ detail }) => { revertPreAuth(detail) }}
        on:update-resources={ async ({ detail }) => { handleNewResources(detail) } }
      />
      </FormLoadingState>
    </CardBody>
  </Card>
  {#if $userResources?.[category]?.[method] && !form.editable}
    <h4 class="mt-3">Data you've added</h4>
    <Row class="g-4 d-flex justify-content-start">
      {#each datasets as dataset}
        {@const {method, source, sourceName} = dataset.collection.getTags()}
        {@const {status, collection} = dataset}
        <Col xs="12" sm="6" lg="4" style="">
          <DatasetView {dataset} {masterPatient}>
            <DropdownMenu slot="menu">
              <DropdownItem on:click={() => showDataset(dataset)}><div class="d-flex justify-content-between w-100">View <Icon name="chevron-right"/></div></DropdownItem>
              {#if form.editable}
                <DropdownItem class="text-primary"on:click={() => updateDataset(collection)}><Icon name="pencil"/> Edit</DropdownItem>
              {:else}
                <DropdownItem class="text-primary"on:click={() => updateDataset(collection)}><Icon name="arrow-repeat"/> Update</DropdownItem>
              {/if}
              <DropdownItem divider />
              <DropdownItem class="text-danger" on:click={() => deleteDataset(category, method, source, sourceName)}><Icon name="trash"/> Delete</DropdownItem>
            </DropdownMenu>
            <Button slot="footer" class="d-flex justify-content-between align-items-center" color="secondary" outline on:click={() => showDataset(dataset)}>
              <div class="d-flex align-items-center" style="min-width: 37px">
                <DatasetStatusLoader {status}>
                  <Badge color="primary">{collection.getResourceCount()}</Badge>
                </DatasetStatusLoader>
              </div>
              <div>View </div>
              <Icon name="chevron-right"/>
            </Button>
          </DatasetView>
        </Col>
      {/each}
    </Row>
  {/if}
{/if}
