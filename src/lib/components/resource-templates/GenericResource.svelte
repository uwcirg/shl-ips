<script lang="ts">
  import type { Resource } from 'fhir/r4';
  import type { ResourceTemplateParams } from '$lib/utils/types';
  import CodeableConcept from '$lib/components/resource-templates/CodeableConcept.svelte';
  import DateLine from '$lib/components/resource-templates/DateLine.svelte';
  import FieldLabel from '$lib/components/resource-templates/FieldLabel.svelte';
  import StatusBadge, { GENERIC_STATUSES } from '$lib/components/resource-templates/StatusBadge.svelte';
  import { choiceDTFields } from '$lib/utils/util';
  import { describeResource } from '$lib/utils/fhirDisplay';

  export let content: ResourceTemplateParams<Resource>; // Define a prop to pass the data to the component

  let resource: Resource;
  $: if (content) resource = content.resource;

  let statusShown = false;

  $: description = resource ? describeResource(resource, { maxOtherFields: 6 }) : undefined;
  $: additionalStatuses = (description?.additionalStatuses ?? []).map((status) => ({ status, usual: GENERIC_STATUSES }));
</script>

{#if description}
<div class="generic-resource">
  <!-- Empty and widthless unless the status is worth a badge -->
  <div class="d-flex flex-wrap align-items-center gap-1" class:mb-1={statusShown}>
    <StatusBadge status={description.status} usual={GENERIC_STATUSES} additional={additionalStatuses} bind:visible={statusShown} />
  </div>
  {#if description.title}
    <div class="fw-bold">{description.title}</div>
  {:else}
    {#each description.headlineConcepts as concept}
      <CodeableConcept codeableConcept={concept} />
    {/each}
  {/if}
  {#if description.conceptFields.length > 0 || description.otherFields.length > 0}
    <ul class="list-unstyled mb-1">
      {#each description.conceptFields as { key, label, text } (key)}
        <li><FieldLabel>{label}</FieldLabel> {text}</li>
      {/each}
      {#each description.otherFields as { key, label, value }}
        <li><FieldLabel>{label}</FieldLabel> {value}</li>
      {/each}
    </ul>
  {/if}
  <!-- Date shows each field by its full name, a date or a period as its value holds -->
  {#each description.dateFields as { key, label, period } (key)}
    <DateLine {label} {period} fields={choiceDTFields(key, resource)} />
  {/each}
</div>
{/if}
