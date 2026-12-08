<!--
  Status notes (a summary expiring soon, records that may be out of date) and hints for steps the
  user hasn't taken yet, each of which the user can dismiss. Nothing is shown until the user's
  data, summaries and preferences have loaded, so no hint flashes up and then disappears.
-->
<script lang="ts">
  import { getContext } from 'svelte';
  import type { Readable } from 'svelte/store';
  import { Alert, Icon } from '@sveltestrap/sveltestrap';
  import { buildDashboardNotices, type DashboardLinks, type SourceInfo } from '$lib/utils/dashboard';
  import type { ShlsStatus } from '$lib/stores/userShlsLoader';
  import type { UserPreferencesStore } from '$lib/stores/userPreferences';
  import type { SHLAdminParams } from '$lib/utils/types';

  export let links: DashboardLinks;
  export let sources: SourceInfo[];
  // While the user's data is still loading, it isn't known what they have imported
  export let sourcesLoading: boolean;

  const shlStore: Readable<SHLAdminParams[]> = getContext('shlStore');
  const shlsStatus: Readable<ShlsStatus> = getContext('shlsStatus');
  const userPreferences: UserPreferencesStore = getContext('userPreferences');
  const preferencesLoaded = userPreferences.loaded;
  const dismissedNotices = userPreferences.dismissedNotices;

  $: ready = $preferencesLoaded && !sourcesLoading && $shlsStatus !== 'pending';
  // Notices are judged against the time the data they're about last changed
  $: now = ($shlStore, sources, new Date());
  $: notices = ready
    ? buildDashboardNotices({
        now,
        // When the summaries couldn't be loaded, nothing is said about them
        shls: $shlsStatus === 'loaded' ? $shlStore : undefined,
        sources,
        links,
        dismissed: $dismissedNotices
      })
    : [];
</script>

{#if notices.length}
  <div class="d-flex flex-column gap-2 mb-3">
    {#each notices as notice (notice.id)}
      <Alert
        color={notice.color}
        fade={false}
        class="d-flex align-items-center gap-3 mb-0"
        toggle={() => userPreferences.dismissNotice(notice.id)}
        closeAriaLabel="Dismiss"
      >
        <Icon name={notice.icon} class="fs-5 flex-shrink-0" />
        <div>
          {notice.message}
          {#if notice.action}
            <a href={notice.action.href} class="alert-link text-nowrap ms-1">{notice.action.label}</a>
          {/if}
        </div>
      </Alert>
    {/each}
  </div>
{/if}
