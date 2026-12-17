<script lang="ts">
  import FieldLabel from '$lib/components/resource-templates/FieldLabel.svelte';
  import type { Consent } from 'fhir/r4';
  import type { ResourceTemplateParams } from '$lib/utils/types';
  import CodeableConcept from '$lib/components/resource-templates/CodeableConcept.svelte';

  export let content: ResourceTemplateParams<Consent>; // Define a prop to pass the data to the component

  let resource: Consent;
  $: if (content) resource = content.resource;
</script>
{#if resource.category?.[0]}
  <CodeableConcept codeableConcept={resource.category?.[0]} />
{/if}
{#if resource.text?.div}
  {@html resource.text.div}
  <br>
{/if}
{#if resource.provision?.code}
  <FieldLabel>Intent</FieldLabel><br>
  <CodeableConcept codeableConcept={resource.provision?.code} />
{/if}
