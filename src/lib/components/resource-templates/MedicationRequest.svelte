<script lang="ts">
  import FieldLabel from '$lib/components/resource-templates/FieldLabel.svelte';
  import { Badge } from '@sveltestrap/sveltestrap';
  import type { BundleEntry, MedicationRequest } from 'fhir/r4';
  import type { ResourceTemplateParams } from '$lib/utils/types';
  import CodeableConcept from '$lib/components/resource-templates/CodeableConcept.svelte';
  import DateLine from '$lib/components/resource-templates/DateLine.svelte';
  import Dosage from '$lib/components/resource-templates/Dosage.svelte';
  import MedicationTemplate, { resolveMedication } from '$lib/components/resource-templates/Medication.svelte';
  import StatusBadge from '$lib/components/resource-templates/StatusBadge.svelte';
  import { choiceDTFields } from '$lib/utils/util';

  export let content: ResourceTemplateParams<MedicationRequest>; // Define a prop to pass the data to the component

  let resource: MedicationRequest;
  $: if (content) resource = content.resource;

  $: medication = resolveMedication(resource, content.entries as BundleEntry[]);
</script>

<StatusBadge status={resource.status} br />
{#if resource.medicationCodeableConcept}
  <CodeableConcept codeableConcept={resource.medicationCodeableConcept} />
{/if}

{#if medication}
  <MedicationTemplate content={{ resource: medication, entries: content.entries }} />
{:else if resource.medicationReference?.display}
  <strong>{resource.medicationReference?.display}</strong>
  <br>
{/if}

{#each resource.reasonReference ?? [] as reason}
  {#if reason.display}
    <FieldLabel>Reason</FieldLabel> {reason.display}<br>
  {/if}
{/each}

<Dosage dosages={resource.dosageInstruction} />

{#if resource.authoredOn}
  <DateLine label="Authored" fields={choiceDTFields("authoredOn", resource)} />
{/if}
{#if resource.dispenseRequest?.validityPeriod}
  <DateLine label="Valid" period fields={{ period: resource.dispenseRequest.validityPeriod }} />
{/if}
