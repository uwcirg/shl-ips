<script lang="ts">
  /***
  Every readable field of a resource, as labelled lines in the resource's own order, then its dates:
  a fuller view of one resource than its template gives, in words rather than codes (see
  describeResourceDetails). References are named from `entries` when the resource they point at is
  among them.

    <ResourceDetails resource={rh.resource} {entries} />
  ***/
  import type { BundleEntry, Resource } from 'fhir/r4';
  import DateLine from '$lib/components/resource-templates/DateLine.svelte';
  import FieldLabel from '$lib/components/resource-templates/FieldLabel.svelte';
  import { describeResourceDetails } from '$lib/utils/fhirDisplay';
  import { choiceDTFields, getEntry } from '$lib/utils/util';

  export let resource: Resource;
  export let entries: BundleEntry[] | undefined = undefined;

  $: details = describeResourceDetails(
    resource,
    entries?.length ? (reference) => getEntry(entries ?? [], reference) : undefined
  );
</script>

<div class="resource-details">
  {#if details.fields.length > 0}
    <ul class="list-unstyled mb-1">
      {#each details.fields as { key, label, text } (key)}
        <li><FieldLabel>{label}</FieldLabel> {text}</li>
      {/each}
    </ul>
  {/if}
  {#each details.dateFields as { key, label, period } (key)}
    <DateLine {label} {period} fields={choiceDTFields(key, resource)} />
  {/each}
</div>
