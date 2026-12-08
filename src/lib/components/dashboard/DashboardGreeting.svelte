<!--
  The dashboard's greeting: "Good morning, Daniel" (changing with the time of day), with a short
  line below it suggesting what to do next.
-->
<script lang="ts">
  import { getContext, onMount } from 'svelte';
  import type { Readable } from 'svelte/store';
  import type { User } from 'oidc-client-ts';
  import type { IAuthService } from '$lib/utils/types';
  import type FHIRDataService from '$lib/utils/FHIRDataService';
  import { getGreeting } from '$lib/utils/dashboard';
  import { getFirstName } from '$lib/utils/util';

  const authService: IAuthService = getContext('authService');
  const user: Readable<User | null> = authService.user;
  const fhirDataService: FHIRDataService = getContext('fhirDataService');
  const demographics = fhirDataService.demographics;

  let hour = new Date().getHours();
  onMount(() => {
    // Keeps the greeting right if the page is left open across noon, say
    const timer = setInterval(() => (hour = new Date().getHours()), 60 * 1000);
    return () => clearInterval(timer);
  });

  $: firstName = getFirstName($demographics, $user?.profile);
  $: greeting = getGreeting(hour);
</script>

<h3>{greeting}{firstName ? `, ${firstName}` : ''}</h3>
<p class="lead text-body-secondary">Pick up where you left off, or choose a next step below.</p>
