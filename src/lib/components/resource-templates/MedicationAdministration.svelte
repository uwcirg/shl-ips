<script lang="ts">
  import FieldLabel from '$lib/components/resource-templates/FieldLabel.svelte';
  import type { BundleEntry, MedicationAdministration } from 'fhir/r4';
  import type { ResourceTemplateParams } from '$lib/utils/types';
  import CodeableConcept from '$lib/components/resource-templates/CodeableConcept.svelte';
  import DateLine from '$lib/components/resource-templates/DateLine.svelte';
  import MedicationTemplate, { quantityText, resolveMedication } from '$lib/components/resource-templates/Medication.svelte';
  import StatusBadge from '$lib/components/resource-templates/StatusBadge.svelte';
  import { choiceDTFields, hasChoiceDTField } from '$lib/utils/util';

  export let content: ResourceTemplateParams<MedicationAdministration>; // Define a prop to pass the data to the component

  let resource: MedicationAdministration;
  $: if (content) resource = content.resource;

  $: medication = resolveMedication(resource, content.entries as BundleEntry[]);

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
    <FieldLabel>Reason</FieldLabel> {reason.display}<br>
  {/if}
{/each}

{#if dosageText}
  {dosageText}<br>
{/if}

{#if hasChoiceDTField("effective", resource)}
  <DateLine label="Administered" fields={choiceDTFields("effective", resource)} />
{/if}
