<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/stores';
  import { getContext } from 'svelte';
  import type { Writable } from 'svelte/store';
  import type { SHLAdminParams, SHLClient } from '$lib/utils/managementClient';
  import type { SHLSubmitEvent, SHCFile } from '$lib/utils/types';
  import { INSTANCE_CONFIG } from '$lib/config/instance_config';
  import AddFile from '$lib/components/app/AddFile.svelte';
  import type { ToastStore } from '$lib/stores/toast';
  import type { ShlsStatus, UserShlsLoader } from '$lib/stores/userShlsLoader';
  import { Alert, Button, Spinner } from '@sveltestrap/sveltestrap';

  let component = INSTANCE_CONFIG.pages.share.component ?? AddFile;

  let shlClient: SHLClient = getContext('shlClient');
  let shlStore: Writable<SHLAdminParams[]> = getContext('shlStore');
  let shlsStatus: Writable<ShlsStatus> = getContext('shlsStatus');
  const userShlsLoader: UserShlsLoader = getContext('userShlsLoader');

  const toast: ToastStore = getContext('toast');

  let shl: SHLAdminParams | undefined;
  let shlStatus = "";
  let patientName = "";
  // Adding to an existing summary: find it once the user's summaries have loaded. Until then
  // (or if they can't be loaded) the form isn't shown, so it can't create a new summary instead.
  $: shlIdParam = $page.url.searchParams.get('shlid');
  $: {
    if (!shlIdParam) {
      // Creating a new summary, not adding to one picked earlier on this page
      shl = undefined;
    } else if ($shlsStatus === 'loaded') {
      shl = $shlStore.find((s) => s.id === shlIdParam);
      if (shl == null) {
        goto('/share');
      }
    }
  }

  async function addFiles(shl:SHLAdminParams, fileList:SHCFile[], patientName?: string, contentType?: string): Promise<SHLAdminParams> {
    for (let i=0; i < fileList.length; i++) {
      shl = await shlClient.addFile(shl, fileList[i], patientName, contentType);
    }
    return shl;
  }

  async function newShlFromShc(details: SHLSubmitEvent): Promise<SHLAdminParams> {
    shlStatus = "Creating SHL";
    let shlCreated = await shlClient.createShl({exp: details.exp, passcode: details.passcode, label: details.label });
    // The created summary is looked up in the user's list for its full details; this throws if
    // the list can't be fetched
    const shls = await userShlsLoader.refresh();
    let fullShlCreated = shls.find((s) => s.id === shlCreated.id);
    if (!fullShlCreated) {
      throw new Error('The new summary was created but could not be found. Check your summaries before trying again.');
    }
    shlStatus = "Adding IPS";
    shlCreated = await addFiles(fullShlCreated, details.shcs, details.patientName, details.contentType);
    return shlCreated;
  }

</script>

<svelte:head>
    <title>Create a Health Link - {INSTANCE_CONFIG.title}</title>
</svelte:head>

{#if shlIdParam && $shlsStatus === 'pending'}
<div class="d-flex align-items-center gap-2 text-body-secondary">
  <Spinner size="sm" /> Loading your summary…
</div>
{:else if shlIdParam && $shlsStatus === 'error'}
<Alert color="danger" fade={false}>
  We couldn't load the summary you're adding to.
  <Button size="sm" color="danger" outline class="ms-2" on:click={() => userShlsLoader.load()}>Try again</Button>
</Alert>
{:else}
{#if shl}
<h4>Add another summary to "{shl.label}"</h4>
<br>
{/if}

<svelte:component this={component}
  status={shlStatus}
  on:shl-submitted={async ({ detail }) => {
    patientName = detail.patientName ?? "";
    if (shl) {
      shl = await addFiles(shl, detail.shcs, patientName, detail.contentType);
      await userShlsLoader.load();
      toast.add({
        message: `Added summary to ${shl.label}`,
        type: 'success'
      });
      goto(`/view/${shl.id}`);
    } else {
      const newShl = await newShlFromShc(detail);
      await userShlsLoader.load();
      toast.add({
        message: `Saved ${newShl.label}`,
        type: 'success'
      });
      goto(`/view/${newShl.id}`);
    }
  }}
/>
{/if}
