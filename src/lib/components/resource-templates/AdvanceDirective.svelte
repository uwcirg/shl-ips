<script lang="ts">
  import FieldLabel from '$lib/components/resource-templates/FieldLabel.svelte';
  import { base64toBlob } from '$lib/utils/util';
  import type { DocumentReferencePOLST, ResourceTemplateParams } from '$lib/utils/types';
  
  export let content: ResourceTemplateParams<DocumentReferencePOLST>; // Define a prop to pass the data to the component

  // Decode base64 attachment data as UTF-8 text
  function decodeText(data: string): string {
    try {
      const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    } catch {
      return 'Unable to decode text content';
    }
  }

  let resource: DocumentReferencePOLST;
  $: resource = content.resource;

  /** Determine if any extension has the revoked status
  let isRevoked = false;
  if (resource.extension) {
    isRevoked = resource.extension.some(
      ext => ext.url === 'http://hl7.org/fhir/us/pacio-adi/StructureDefinition/adi-document-revoke-status-extension' && ext.valueCoding.code === 'cancelled'
    );
  }
*/

  // Determine if any extension has the revoked status reactively
  let isRevoked = false;

  // Collect any structured body field extension values for display
  let structuredFields: Record<string, unknown> = {};

  // Reactive declaration to update isRevoked and structuredFields when resource.extension changes
  $: {
    if (resource.extension) {
      isRevoked = resource.extension.some(
        ext => ext.url === 'http://hl7.org/fhir/us/pacio-adi/StructureDefinition/adi-document-revoke-status-extension'
        && ext.valueCoding?.code === 'cancelled'
      );

      structuredFields = resource.extension.reduce((acc, ext) => {
        if (ext.url.startsWith('http://fhir.cirg.uw.edu/StructuredBodyFields/')) {
          let valueField = Object.keys(ext).find(key => key.startsWith('value'));
          if (valueField) {
            acc[ext.url.split('/').pop() as string] = ext[valueField];
          }
        }
        return acc;
      }, structuredFields);

    }
  }
</script>

<div class:is-revoked={isRevoked}>

<!--
Type: {resource.resourceType}
<br>
Text:
{#if resource.text && resource.text.div}
  {resource.text.div}
{:else}
  <i>No text provided in resource</i>
{/if}
<br>
-->

{#if resource.category}
  <FieldLabel>Category</FieldLabel>
  {resource.category?.[0].coding?.[0].display} (LOINC {resource.category?.[0].coding?.[0].code})
  <br>
{/if}
{#if resource.type?.coding}
  <FieldLabel>Type</FieldLabel>
  <!-- 42348-3 is for "Advance Directive"; per cthon, it's presence here is redundant w/ category above. -->
  {#if resource.type?.coding?.[0]}
    {resource.type?.coding?.[0].display} (LOINC {resource.type?.coding?.[0].code})
  {/if}
  {#if resource.type?.coding?.[1]}
    {resource.type?.coding?.[1].display} (LOINC {resource.type?.coding?.[1].code})
  {/if}
  <br>
{/if}
{#if resource.description}
  <FieldLabel>Description</FieldLabel> {resource.description}
  <br>
{/if}
{#if resource.author?.[0].display}
  <FieldLabel>Author</FieldLabel> {resource.author[0].display}
  <br>
{/if}
{#if resource.identifier?.[0].system == 'https://mydirectives.com/standards/terminology/namingSystem/setId'}
  <FieldLabel>setId</FieldLabel> {resource.identifier[0].value}
  <br>
{/if}
{#if resource.extension?.[0].url == 'http://hl7.org/fhir/us/ccda/StructureDefinition/VersionNumber'}
  <!-- As of the July '24 this is now a unix time stamp --> 
  <FieldLabel>Version number</FieldLabel> {resource.extension[0].valueInteger}
  <br>
{/if}
<!-- This is the date that the DocumentReference resource was created, not of interest.
<b>Date:</b>
{#if resource.date}
  {resource.date}
{/if}
<br>
-->

{#if resource.status}
  <FieldLabel>Status</FieldLabel> {resource.status}
  <br>
{/if}

<!-- Revoke Status -->
{#if resource.extension}
  {#each resource.extension as ext}
    {#if ext.url == 'http://hl7.org/fhir/us/pacio-adi/StructureDefinition/adi-document-revoke-status-extension'}
      <FieldLabel>Revoke Status</FieldLabel> {ext.valueCoding?.code}
      <br>
    {/if}
  {/each}
{/if}

{#if resource.docStatus}
<FieldLabel>docStatus</FieldLabel> {resource.docStatus}
<br>
{/if}
{#if resource.description}
  {resource.description}
  <br>
{/if}

{#if structuredFields.isPolst && (structuredFields.isCpr || structuredFields.isComfortTreatments || structuredFields.isAdditionalTx || structuredFields.isMedicallyAssisted)}
  <br>
  <FieldLabel>POLST Details</FieldLabel>
    <ul>
      {#if structuredFields.isCpr}
        <ol>
          <b>
            {#if structuredFields.doNotPerformCpr}
              This includes an order to NOT perform CPR.
            {:else}
              This includes an order to perform CPR.
            {/if}
          </b>
        </ol>
      {/if}

      {#if structuredFields.isComfortTreatments}
        <ol>
          {#if structuredFields.doNotPerformComfortTreatments}
            <b>This includes an order to NOT perform treatments:</b> {@html structuredFields.detailComfortTreatments ?? "Unknown"}
          {:else}
            <b>This includes an order to perform {structuredFields.typeComfortTreatments ? `${structuredFields.typeComfortTreatments.toLowerCase()}` : 'treatments'}:</b> {@html structuredFields.detailComfortTreatments}
          {/if}
        </ol>
      {/if}

      {#if structuredFields.isAdditionalTx}
        <ol>
          {#if structuredFields.doNotPerformAdditionalTx}
            <b>This includes an order to NOT perform additional treatments:</b> {@html structuredFields.detailAdditionalTx ?? "Unknown"}
          {:else}
            <b>This includes an order to perform additional treatments:</b> {@html structuredFields.detailAdditionalTx ?? "Unknown"}
          {/if}
        </ol>
      {/if}

      {#if structuredFields.isMedicallyAssisted}
        <ol>
          {#if structuredFields.doNotPerformMedicallyAssisted}
            <b>This includes an order to NOT perform medically assisted nutrition:</b> {@html structuredFields.detailMedicallyAssisted ?? "Unknown"}
          {:else}
            <b>This includes an order to perform medically assisted nutrition:</b> {@html structuredFields.detailMedicallyAssisted ?? "Unknown"}
          {/if}
        </ol>
      {/if}
</ul>
{/if}

{#if resource.content}
<!-- FIXME This iteration not ideal - should iterate whether pdf present or not, as created & pdfSignedDate (ill-named) actually refer to the larger context of the DR, not the pdf... as it stands the Personal Advance Care Plan Document won't show created/signed (bug), tho we don't care so much about that one in IPS. 
-->
  {#if resource.pdfSignedDate}
    <FieldLabel>Digitally signed</FieldLabel> {new Date(resource.pdfSignedDate).toLocaleString()}
    <br>
  {/if}
  {#each resource.content as content}
    {#if content.attachment.data}
      {#if content.attachment.creation}
        <FieldLabel>Created</FieldLabel> {new Date(content.attachment.creation).toLocaleString()}
        <br>
      {/if}
      {#if content.attachment.contentType === "application/pdf"}
        <FieldLabel>PDF present</FieldLabel>
        {#await base64toBlob(content.attachment.data, content.attachment.contentType)}
          Loading...
        {:then url}
          <a href={url} target="_blank" rel="noopener noreferrer">View</a>
        {/await}
      {:else if content.attachment.contentType === "text/plain"}
        <FieldLabel>Text</FieldLabel>
        <p class="attachment-text">{decodeText(content.attachment.data)}</p>
      {/if}
    {/if}
  {/each}
{/if}

</div>

<style>
  .attachment-text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    margin: 0.25em 0;
    font-family: inherit;
  }
  .is-revoked {
    background-color: #f0f0f0; /* Light gray background */
    padding: 10px;
    border-radius: 5px;
    background-image: 
      linear-gradient(135deg, rgba(255,255,255,0.5) 25%, transparent 25%),
      linear-gradient(225deg, rgba(255,255,255,0.5) 25%, transparent 25%),
      linear-gradient(45deg, rgba(255,255,255,0.5) 25%, transparent 25%),
      linear-gradient(315deg, rgba(255,255,255,0.5) 25%, transparent 25%);
    background-size: 40px 40px; /* Adjusts the size of the pattern */
    background-position: 15px 15px; /* Adjusts the offset of the pattern */
    opacity: 0.95; /* Slight transparency for a more subtle effect */
  }
</style>
