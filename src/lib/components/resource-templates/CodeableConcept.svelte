<script lang="ts">
  import { Badge, Col, Row} from '@sveltestrap/sveltestrap';
  import type { CodeableConcept } from "fhir/r4";
  import { getContext } from 'svelte';
  import { readable } from 'svelte/store';
  import { DISPLAY_OPTIONS, type DisplayOptions } from '$lib/components/resource-templates/displayOptions';

  export let codeableConcept: CodeableConcept; // Define a prop to pass the data to the component
  export let badge: boolean | undefined = undefined; // overrides the surrounding ResourceDisplay setting when set
  export let bold = true;
  // The default slot is placed right after the first line, so a caller can continue that line
  // (an Observation's value beside its code):
  //   <CodeableConcept codeableConcept={code}><strong>:</strong> {value}</CodeableConcept>

  const ctxBadges = getContext<DisplayOptions | undefined>(DISPLAY_OPTIONS)?.showCodeBadges ?? readable(false);
  $: showBadge = badge ?? $ctxBadges;

  let codeSet: Set<string>;
  $: if (codeableConcept) {
    codeSet = new Set();
    if (codeableConcept?.coding) {
      codeableConcept.coding.forEach(coding => {
        if (coding.display !== undefined) {
          codeSet.add(coding.display);
        }
      });
    }
    if (codeableConcept?.text) {
      codeSet.add(codeableConcept.text);
    }
    if (codeSet.size === 0) {
      codeSet.add("Unknown");
    }
    codeSet = new Set([...codeSet]);
  }

  $: hasCoding = (codeableConcept?.coding?.length ?? 0) > 0;
  // The lines shown: each coding's display and the text, or the text alone without codings
  $: lines = hasCoding ? [...codeSet] : codeableConcept?.text ? [codeableConcept.text] : [];
</script>

{#if lines.length > 0}
  <Row class="flex-wrap-reverse justify-content-start">
    <Col class="col-auto">
    {#each lines as line, index}
      {#if index === 0 && bold}<strong>{line}</strong>{:else}{line}{/if}{#if index === 0}<slot />{/if}<br>
    {/each}
    </Col>
    {#if hasCoding}
      <Col class="col-auto">
        {#if showBadge}
          <Badge color="primary">{codeableConcept.coding?.[0].system} : {codeableConcept.coding?.[0].code ?? "unknown"}</Badge>
          <br>
        {/if}
      </Col>
    {/if}
  </Row>
{/if}