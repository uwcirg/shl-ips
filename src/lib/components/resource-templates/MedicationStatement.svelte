<script lang="ts">
  import type { BundleEntry, Medication, MedicationStatement } from "fhir/r4";
  import CodeableConcept from '$lib/components/resource-templates/CodeableConcept.svelte';
  import DateLine from '$lib/components/resource-templates/DateLine.svelte';
  import Dosage from '$lib/components/resource-templates/Dosage.svelte';
  import MedicationTemplate from '$lib/components/resource-templates/Medication.svelte';
  import StatusBadge from '$lib/components/resource-templates/StatusBadge.svelte';
  import { getEntry, choiceDTFields, hasChoiceDTField } from '$lib/utils/util';
  import type { ResourceTemplateParams } from '$lib/utils/types';

  export let content: ResourceTemplateParams<MedicationStatement>; // Define a prop to pass the data to the component

  let resource: MedicationStatement;
  $: if (content) resource = content.resource;

  let medication: Medication | undefined;

  $: {
    if (resource) {
      if (resource.medicationReference) {
        if (resource.contained?.[0]?.resourceType === 'Medication') {
          // If the medication is contained in the resource
          medication = resource.contained[0];
        } else if (resource.medicationReference?.reference) {
          // If the medication is referenced
          medication = getEntry(content.entries as BundleEntry[], resource.medicationReference.reference) as Medication;
        }
      }
    }
  }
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
    Reason: {reason.display}<br>
  {/if}
{/each}

{#if resource.medicationCodeableConcept?.coding?.filter((c) => c.system === "http://hl7.org/fhir/uv/ips/CodeSystem/absent-unknown-uv-ips").length === 0 }
  <Dosage dosages={resource.dosage} />
{/if}

{#if hasChoiceDTField("effective", resource)}
  <DateLine label="Effective" fields={choiceDTFields("effective", resource)} />
{/if}
