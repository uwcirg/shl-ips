<!--
  "Your shareable health summaries": the user's most recent summaries, each linking to where it
  can be managed and shared, with a link to all of them and a button to create a new one.
-->
<script lang="ts">
  import { getContext } from 'svelte';
  import type { Readable } from 'svelte/store';
  import { Alert, Badge, Button, Card, CardBody, CardFooter, Icon } from '@sveltestrap/sveltestrap';
  import DashboardActionButton from '$lib/components/dashboard/DashboardActionButton.svelte';
  import LoadingDots from '$lib/components/dashboard/LoadingDots.svelte';
  import {
    describeShlExpiry,
    getRecentShls,
    getShlLabel,
    type DashboardLinks
  } from '$lib/utils/dashboard';
  import type { ShlsStatus, UserShlsLoader } from '$lib/stores/userShlsLoader';
  import type { SHLAdminParams } from '$lib/utils/types';

  // How many summaries to show
  const COUNT = 3;

  export let links: DashboardLinks;

  const shlStore: Readable<SHLAdminParams[]> = getContext('shlStore');
  const shlsStatus: Readable<ShlsStatus> = getContext('shlsStatus');
  const userShlsLoader: UserShlsLoader = getContext('userShlsLoader');

  // Expiry is judged against the time the list was last updated
  $: now = ($shlStore, new Date());
  $: recentShls = getRecentShls($shlStore, COUNT);
</script>

<Card class="h-100">
  <CardBody class="d-flex flex-column">
    <div class="d-flex align-items-baseline justify-content-between gap-2 mb-3">
      <h5 class="mb-0">Your shareable health summaries</h5>
      {#if links.summaries && $shlsStatus === 'loaded' && $shlStore.length}
        <a href={links.summaries} class="small flex-shrink-0">View all</a>
      {/if}
    </div>
    {#if $shlsStatus === 'pending'}
      <div class="d-flex justify-content-center py-4 text-body-secondary">
        <LoadingDots size={0.75} label="Loading your summaries" />
      </div>
    {:else if $shlsStatus === 'error'}
      <Alert color="danger" fade={false} class="mb-0">
        We couldn't load your summaries.
        <Button size="sm" color="danger" outline class="ms-2" on:click={() => userShlsLoader.load()}>
          Try again
        </Button>
      </Alert>
    {:else if recentShls.length}
      <p class="small text-body-secondary mb-2">Most recent summaries</p>
      <div class="d-flex flex-column gap-2">
        {#each recentShls as { shl, index } (shl.id)}
          {@const expiry = describeShlExpiry(shl, now)}
          <DashboardActionButton
            href="/view/{shl.id}"
            icon="qr-code"
            color={expiry.status === 'expired' || expiry.status === 'inactive' ? 'secondary' : 'success'}
            title={getShlLabel(shl, index)}
            truncateTitle
          >
            <svelte:fragment slot="description">
              {#if expiry.status === 'expiring'}
                <Badge color="warning">{expiry.text}</Badge>
              {:else if expiry.status === 'expired' || expiry.status === 'inactive'}
                <Badge color="secondary">{expiry.text}</Badge>
              {:else}
                {expiry.text}
              {/if}
            </svelte:fragment>
          </DashboardActionButton>
        {/each}
      </div>
    {:else}
      <div
        class="flex-grow-1 d-flex flex-column align-items-center justify-content-center border border-2 border-dashed rounded-5 text-center p-4"
      >
        <Icon name="qr-code" class="display-1 text-body-tertiary opacity-50 mb-2" />
        <p class="text-body-secondary" style="max-width: 40rem" class:mb-0={!links.share}>
          You haven't created a summary yet. Choose the data that represents your care, and share it
          securely with your providers or loved ones through a link or QR code.
        </p>
        {#if links.share}
          <Button color="success" href={links.share}>Create your first summary</Button>
        {/if}
      </div>
    {/if}
  </CardBody>
  {#if links.share && $shlsStatus === 'loaded' && $shlStore.length}
    <CardFooter class="d-flex flex-wrap gap-2 justify-content-end">
      <Button color="success" href={links.share}>Create a new summary</Button>
    </CardFooter>
  {/if}
</Card>
