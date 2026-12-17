<script lang="ts">
  import FieldLabel from '$lib/components/resource-templates/FieldLabel.svelte';
  import type { BundleEntry, CarePlan, CodeableConcept as FhirCodeableConcept, Condition } from 'fhir/r4';
  import type { ResourceTemplateParams } from '$lib/utils/types';
  import DateLine from '$lib/components/resource-templates/DateLine.svelte';
  import StatusBadge from '$lib/components/resource-templates/StatusBadge.svelte';
  import { getCodeLabel, getEntry } from '$lib/utils/util';

  export let content: ResourceTemplateParams<CarePlan>; // Define a prop to pass the data to the component

  let resource: CarePlan;
  $: if (content) resource = content.resource;

  // The plan's name: its title, else the first category with text or a display
  $: namedCategory = (resource.category ?? []).find((category) =>
    category.text || category.coding?.some((coding) => coding.display)
  );
  $: heading = resource.title || getCodeLabel(namedCategory);

  $: activityCodes = (resource.activity ?? [])
    .map((activity) => activity.detail?.code)
    .filter((code): code is FhirCodeableConcept => !!code);

  // The places the activities happen, each listed once
  $: locations = [...new Set(
    (resource.activity ?? [])
      .map((activity) => activity.detail?.location?.display)
      .filter((display): display is string => !!display)
  )];

  // What the plan addresses: the referenced Condition's code, else the reference's own display
  $: addressed = [...new Set(
    (resource.addresses ?? [])
      .map((reference) => {
        // getEntry returns the resource itself, not its bundle entry
        const target = reference.reference
          ? getEntry((content.entries ?? []) as BundleEntry[], reference.reference)
          : undefined;
        const conditionText = target?.resourceType === 'Condition'
          ? getCodeLabel((target as Condition).code)
          : '';
        return conditionText || reference.display;
      })
      .filter((text): text is string => !!text)
  )];
</script>

<StatusBadge status={resource.status} br />

{#if heading}
  <strong>{heading}</strong><br>
{/if}

{#if addressed.length > 0}
  <FieldLabel>Addresses</FieldLabel> {addressed.join(', ')}<br>
{/if}

<!-- Plain text in each item: a CodeableConcept's row layout pulls it away from the bullet -->
{#if activityCodes.length > 0}
  <ul class="ps-4 mb-0">
    {#each activityCodes as code}
      <li>{getCodeLabel(code)}</li>
    {/each}
  </ul>
{/if}

{#if locations.length > 0}
  <FieldLabel>Location</FieldLabel> {locations.join(', ')}<br>
{/if}

{#if resource.period}
  <DateLine period fields={{ period: resource.period }} />
{/if}
