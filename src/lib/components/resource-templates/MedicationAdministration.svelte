<script lang="ts">
  import type { BundleEntry, Medication, MedicationAdministration } from 'fhir/r4';
  import type { ResourceTemplateParams } from '$lib/utils/types';
  import CodeableConcept from '$lib/components/resource-templates/CodeableConcept.svelte';
  import DateLine from '$lib/components/resource-templates/DateLine.svelte';
  import MedicationTemplate, { quantityText } from '$lib/components/resource-templates/Medication.svelte';
  import StatusBadge from '$lib/components/resource-templates/StatusBadge.svelte';
  import { getEntry, choiceDTFields, hasChoiceDTField } from '$lib/utils/util';

  export let content: ResourceTemplateParams<MedicationAdministration>; // Define a prop to pass the data to the component

  let resource: MedicationAdministration;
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

  // An administration has a single dosage of its own shape (not the Dosage type Dosage.svelte
  // takes): what was given and how, e.g. "500 mg (Intravenous)"
  $: dosage = resource?.dosage;
  $: dosageText = dosage?.text ?? [
    quantityText(dosage?.dose),
    dosage?.route?.coding?.[0]?.display ? `(${dosage.route.coding[0].display})` : undefined
  ].filter(Boolean).join(' ');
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

{#if dosageText}
  {dosageText}<br>
{/if}

{#if hasChoiceDTField("effective", resource)}
  <DateLine label="Administered" fields={choiceDTFields("effective", resource)} />
{/if}
