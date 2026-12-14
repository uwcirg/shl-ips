<script lang="ts">
  import FieldLabel from '$lib/components/resource-templates/FieldLabel.svelte';
  import type { BundleEntry, MedicationStatement } from "fhir/r4";
  import CodeableConcept from '$lib/components/resource-templates/CodeableConcept.svelte';
  import DateLine from '$lib/components/resource-templates/DateLine.svelte';
  import Dosage from '$lib/components/resource-templates/Dosage.svelte';
  import MedicationTemplate, { resolveMedication } from '$lib/components/resource-templates/Medication.svelte';
  import StatusBadge from '$lib/components/resource-templates/StatusBadge.svelte';
  import { choiceDTFields, hasChoiceDTField } from '$lib/utils/util';
  import type { ResourceTemplateParams } from '$lib/utils/types';

  export let content: ResourceTemplateParams<MedicationStatement>; // Define a prop to pass the data to the component

  let resource: MedicationStatement;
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

{#if resource.medicationCodeableConcept?.coding?.filter((c) => c.system === "http://hl7.org/fhir/uv/ips/CodeSystem/absent-unknown-uv-ips").length === 0 }
  <Dosage dosages={resource.dosage} />
{/if}

{#if hasChoiceDTField("effective", resource)}
  <DateLine label="Effective" fields={choiceDTFields("effective", resource)} />
{/if}
