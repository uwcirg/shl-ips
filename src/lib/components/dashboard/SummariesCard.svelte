<!--
  "Your shareable health summaries": the user's most recent summaries, each linking to where it
  can be managed and shared, then recent activity across all of them (who has viewed them, and
  links expiring), with a link to all of them and a button to create a new one.
-->
<script lang="ts">
  import { getContext } from 'svelte';
  import type { Readable } from 'svelte/store';
  import { Alert, Button, Card, CardBody, CardFooter, Icon } from '@sveltestrap/sveltestrap';
  import DashboardActionButton from '$lib/components/dashboard/DashboardActionButton.svelte';
  import LoadingDots from '$lib/components/dashboard/LoadingDots.svelte';
  import {
    describeShlExpiry,
    getRecentShls,
    getDashboardActivity,
    getShlLabel,
    isActiveShl,
    type DashboardLinks
  } from '$lib/utils/dashboard';
  import type { ShlsStatus, UserShlsLoader } from '$lib/stores/userShlsLoader';
  import type { SHLClient } from '$lib/utils/managementClient';
  import type { ActivityEntry, SHLAdminParams } from '$lib/utils/types';

  // How many summaries to show
  const COUNT = 3;
  // How many activity entries to show, and how many to fetch to find them: some fetched entries
  // aren't shown (the user's own changes, or ones for deleted summaries)
  const ACTIVITY_COUNT = 3;
  const ACTIVITY_FETCH_LIMIT = 20;

  export let links: DashboardLinks;

  const shlStore: Readable<SHLAdminParams[]> = getContext('shlStore');
  const shlsStatus: Readable<ShlsStatus> = getContext('shlsStatus');
  const userShlsLoader: UserShlsLoader = getContext('userShlsLoader');
  const shlClient: SHLClient = getContext('shlClient');

  // Expiry is judged against the time the list was last updated
  $: now = ($shlStore, new Date());
  $: recentShls = getRecentShls($shlStore, COUNT);

  // The user's activity, fetched again whenever their list of summaries changes. Only the latest
  // request's result is used.
  let activityEntries: ActivityEntry[] = [];
  let activityStatus: 'pending' | 'loaded' | 'error' = 'pending';
  let latestActivityRequest = 0;
  async function loadActivity() {
    const request = ++latestActivityRequest;
    activityStatus = 'pending';
    try {
      const entries = await shlClient.getActivity({ limit: ACTIVITY_FETCH_LIMIT });
      if (request !== latestActivityRequest) return;
      activityEntries = entries;
      activityStatus = 'loaded';
    } catch (error) {
      if (request !== latestActivityRequest) return;
      // Shown in the card; the rest of the dashboard still works, so this isn't reported further
      console.error(error);
      activityStatus = 'error';
    }
  }
  // Reload only when summaries are added or removed: the list is replaced with an identical copy
  // whenever it's fetched again, which shouldn't fetch the activity again too
  $: shlIds = $shlsStatus === 'loaded' ? $shlStore.map((shl) => shl.id).join(',') : '';
  $: if (shlIds) loadActivity();
  $: activity = getDashboardActivity(activityEntries, $shlStore, ACTIVITY_COUNT, now);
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
          {@const active = isActiveShl(shl, now)}
          <DashboardActionButton
            href="/view/{shl.id}"
            icon="qr-code"
            color={active ? 'success' : 'secondary'}
            title={getShlLabel(shl, index)}
            truncateTitle
          >
            <svelte:fragment slot="description">
              {#if !active}
                <span class="text-danger-emphasis">{expiry.text}</span>
              {:else if expiry.status === 'expiring'}
                <span class="text-warning-emphasis">{expiry.text}</span>
              {:else}
                {expiry.text}
              {/if}
            </svelte:fragment>
          </DashboardActionButton>
        {/each}
      </div>
      <p class="small text-body-secondary mt-3 mb-2">Recent activity</p>
      {#if activityStatus === 'pending'}
        <div class="text-body-secondary">
          <LoadingDots label="Loading recent activity" />
        </div>
      {:else if activityStatus === 'error'}
        <p class="small text-body-secondary mb-0">
          We couldn't load your recent activity.
          <Button color="link" size="sm" class="p-0 align-baseline" on:click={loadActivity}>
            Try again
          </Button>
        </p>
      {:else if activity.length}
        <div class="list-group list-group-flush small">
          {#each activity as item (`${item.time}|${item.shlId}|${item.text}`)}
            <a
              href="/view/{item.shlId}"
              class="list-group-item list-group-item-action d-flex align-items-center gap-2 px-0"
            >
              <Icon name={item.icon} class="text-body-secondary flex-shrink-0" />
              <span class="flex-grow-1 min-w-0 text-truncate" title={item.text}>{item.text}</span>
              <span class="text-body-secondary flex-shrink-0">{item.when}</span>
            </a>
          {/each}
        </div>
      {:else}
        <p class="small text-body-secondary mb-0">No one has viewed your summaries yet.</p>
      {/if}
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
