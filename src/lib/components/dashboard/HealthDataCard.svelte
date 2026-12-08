<!--
  "Your health data": a summary of the kinds of sources the user has connected, linking to where
  they can see them, with buttons to review the data or import more.
-->
<script lang="ts">
  import { Button, Card, CardBody, CardFooter } from '@sveltestrap/sveltestrap';
  import DashboardActionButton from '$lib/components/dashboard/DashboardActionButton.svelte';
  import { summarizeSources, type DashboardLinks, type SourceInfo } from '$lib/utils/dashboard';

  export let links: DashboardLinks;
  export let sources: SourceInfo[];
  // While the user's data is still loading, it isn't known what they have connected
  export let sourcesLoading: boolean;
</script>

<Card class="h-100">
  <CardBody>
    <h5 class="card-title mb-3">Your health data</h5>
    {#if links.records}
      <!-- For now this goes to the records page; it will point at the list of sources later.
           The wrapper keeps the tile at its natural height: it fills its parent's height (to line
           up in grids), and the card body here is stretched to fill the card. -->
      <div>
        <DashboardActionButton href={links.records} icon="building" title="Your connected sources">
          <svelte:fragment slot="description">
            {#if sourcesLoading}
              <span class="placeholder-glow d-block">
                <span class="placeholder col-8" aria-hidden="true"></span>
                <span class="visually-hidden">Loading your sources</span>
              </span>
            {:else}
              {summarizeSources(sources)}
            {/if}
          </svelte:fragment>
        </DashboardActionButton>
      </div>
    {/if}
  </CardBody>
  {#if links.records || links.addData}
    <CardFooter class="d-flex flex-wrap gap-2 justify-content-end">
      {#if links.records}
        <Button color="primary" outline href={links.records}>Review your health data</Button>
      {/if}
      {#if links.addData}
        <Button color="primary" href={links.addData}>Import new data</Button>
      {/if}
    </CardFooter>
  {/if}
</Card>
