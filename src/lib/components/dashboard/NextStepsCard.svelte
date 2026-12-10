<!--
  "Build your health summary": action tiles for the main things to do in the app. Each tile is
  shown only if its page or form exists in this instance, and the import tiles change their
  wording once the user has imported that kind of data.
-->
<script lang="ts">
  import { Card, CardBody, Col, Row } from '@sveltestrap/sveltestrap';
  import DashboardActionButton from '$lib/components/dashboard/DashboardActionButton.svelte';
  import { hasSourceType, type DashboardLinks, type SourceInfo } from '$lib/utils/dashboard';
  import { onMount, type ComponentProps } from 'svelte';

  export let links: DashboardLinks;
  export let sources: SourceInfo[];
  // While the user's data is still loading, it isn't known what they have imported
  export let sourcesLoading: boolean;

  let hasProvider = false;
  let hasInsurance = false;
  onMount(() => {
    hasProvider = !sourcesLoading && hasSourceType(sources, 'provider');
    hasInsurance = !sourcesLoading && hasSourceType(sources, 'insurance');
  });

  $: tiles = [
    links.provider && {
      href: links.provider,
      icon: 'hospital',
      color: 'primary',
      title: 'Add data from your healthcare provider',
      description: hasProvider
        ? 'Add or update records from your providers.'
        : 'Connect to your clinic or hospital to bring in your records.'
    },
    links.insurance && {
      href: links.insurance,
      icon: 'umbrella',
      color: 'orange',
      title: 'Add data from your insurance provider',
      description: hasInsurance
        ? 'Add or update coverage information from your health plan.'
        : 'Bring in claims and coverage information from your health plan.'
    },
    links.records && {
      href: links.records,
      icon: 'heart-pulse',
      color: 'danger',
      title: 'Review your health records',
      description: "Explore everything you've collected so far."
    },
    links.story && {
      href: links.story,
      icon: 'journal-text',
      color: 'purple',
      title: 'Tell your health story',
      description: 'Add notes about your history, goals, and care needs that a provider should know about you.'
    },
    links.share && {
      href: links.share,
      icon: 'qr-code',
      color: 'success',
      title: 'Create a shareable health summary',
      description: 'Customize a summary of your health to share with your provider or loved ones.'
    }
  ].filter(
    (tile): tile is {
      href: string;
      icon: string;
      color: ComponentProps<DashboardActionButton>['color'];
      title: string;
      description: string;
    } => !!tile
  );
</script>

{#if tiles.length > 0}
  <Card>
    <CardBody>
      <h5 class="mb-3">Build your health summary</h5>
      <Row class="g-3">
        {#each tiles as tile (tile.href)}
          <Col xs="12" md="6">
            <DashboardActionButton {...tile} />
          </Col>
        {/each}
      </Row>
    </CardBody>
  </Card>
{/if}
