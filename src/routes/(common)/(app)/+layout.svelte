<script lang="ts">
  import { getContext, setContext, onMount } from 'svelte';
  import { writable, type Writable, type Readable } from 'svelte/store';
  import {
    Col,
    Row
  } from '@sveltestrap/sveltestrap';
  import type { IAuthService } from '$lib/utils/types';
  import { type User } from 'oidc-client-ts';
  import type { SHLAdminParams } from '$lib/utils/types';
  import { type SHLClient } from '$lib/utils/managementClient';
  import FHIRDataService from '$lib/utils/FHIRDataService';
  import type { LayoutData } from './$types';
  import { invalidateAll } from '$app/navigation';
  import { buildColorMap } from '$lib/utils/colors';
  import { getFriendlySourceNames, getSourceLabels } from '$lib/utils/resourceCollectionUtils';
  import { createUserPreferences } from '$lib/stores/userPreferences';
  import { createUserShlsLoader, type ShlsStatus } from '$lib/stores/userShlsLoader';
  import { reportError } from '$lib/utils/reportError';

  export let data: LayoutData;

  let authService: IAuthService = getContext('authService');
  let user: Readable<User | null> = authService.user;

  let fhirDataService: FHIRDataService = getContext('fhirDataService');
  let userResources = fhirDataService.userResources;

  // The colour of each source, by the name it's shown under
  const colorMap = writable<Map<string, string>>(new Map());
  setContext('colorMap', colorMap);
  // The name each dataset's source is shown under, by dataset key (see getSourceLabels)
  const sourceLabels = writable<Map<string, string>>(new Map());
  setContext('sourceLabels', sourceLabels);
  $: if ($userResources) {
    let collectionInfo = fhirDataService.getAllResourceCollections().map(c => c.getTags());
    $sourceLabels = getSourceLabels(collectionInfo);
    let friendlySourceNames = getFriendlySourceNames(collectionInfo);
    $colorMap = buildColorMap(friendlySourceNames);
  }

  let shlStore: Writable<SHLAdminParams[]> = getContext('shlStore');
  let shlsStatus: Writable<ShlsStatus> = getContext('shlsStatus');
  let shlClient: SHLClient = getContext('shlClient');

  // Per-user state for signed-in pages, such as dismissed dashboard notices
  const userPreferences = createUserPreferences();
  setContext('userPreferences', userPreferences);
  $: userPreferences.setUser($user?.profile.sub ?? '');

  // Loads the user's summaries into shlStore and keeps shlsStatus up to date. Pages refresh the
  // list, or retry after a failure, through the 'userShlsLoader' context.
  const userShls = createUserShlsLoader({
    shlStore,
    status: shlsStatus,
    fetchShls: () => shlClient.fetchUserShls(),
    onError: (error) => reportError(error)
  });
  setContext('userShlsLoader', userShls);

  $: {
    // Clears the previous user's summaries when the user changes or signs out
    userShls.setUser($user?.profile.sub ?? '');
    if ($user) {
      userShls.load();
    }
  }

  async function checkUser() {
    await authService.isAuthenticated();
    if ($user) {
      if (data.unauthenticated) {
        // User is valid but cookie was missing/invalid — sync current token.
        // No renewal happens here, so AuthService's own event-driven sync
        // (see addUserLoaded) never fires; sync explicitly.
        const token = await authService.getAccessToken();
        if (token) {
          const synced = await authService.syncTokenToServer(token);
          if (synced) {
            await invalidateAll();
            return;
          }
        }
        // Couldn't recover a usable token/cookie — force a fresh login
        // rather than leaving the page stuck on data.unauthenticated.
        await authService.login();
        return;
      }
      let now = Date.now() / 1000;
      if (($user.expires_at ?? 0) < now) {
        await authService.renewToken();
        await invalidateAll();
      }
    } else {
      await authService.login();
    }
  }

  // AuthService only clears the user when a session ends; pages under this
  // layout need a session, so the redirect to sign-in happens here.
  let userChecked = false;
  $: if (userChecked && !$user) {
    authService.login();
  }

  onMount(async () => {
    await checkUser();
    userChecked = true;
    if (!data.unauthenticated) {
      // The user's summaries are loaded by the reactive block above, whenever the user is set
      await fhirDataService.loadUserData();
    }
  });

</script>
{#if $user}
  <Row class="flex-fill">
    <Col class = "d-flex flex-column">
      <slot />
    </Col>
  </Row>
{:else}
  <!-- TODO: Replace with loader animation -->
  Loading...
{/if}
