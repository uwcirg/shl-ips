<script lang="ts">
  import type { Resource } from 'fhir/r4';
  import type { ResourceTemplateParams } from '$lib/utils/types';
  import CodeableConcept from '$lib/components/resource-templates/CodeableConcept.svelte';
  import DateLine from '$lib/components/resource-templates/DateLine.svelte';
  import FieldLabel from '$lib/components/resource-templates/FieldLabel.svelte';
  import StatusBadge, { GENERIC_STATUSES } from '$lib/components/resource-templates/StatusBadge.svelte';
  import { choiceDTFields } from '$lib/utils/util';

  export let content: ResourceTemplateParams<Resource>; // Define a prop to pass the data to the component

  let resource: Resource;
  $: if (content) resource = content.resource;

  // Fields checked in priority order, since a resource will only ever surface one of each kind
  const CONCEPT_FIELDS = ['code', 'type', 'category', 'class'];
  // A FHIR date, dateTime or instant: a year and month at least, with optional day, time and zone
  const DATE_PATTERN = /^\d{4}-\d{2}(-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?)?$/;
  // A year alone is also a valid FHIR date, but too easily some other number, so it only counts in a
  // field whose name says it is a date
  const YEAR_PATTERN = /^\d{4}$/;
  // The type suffix of a choice field (effectiveDateTime, onsetPeriod), left off its label
  const CHOICE_SUFFIX = /(DateTime|Period|Instant)$/;
  const NOISE_KEYS = new Set(['resourceType', 'id', 'meta', 'text', 'contained', 'extension', 'modifierExtension', 'implicitRules', 'language']);

  function isCodeableConcept(value: any): boolean {
    return !!value && typeof value === 'object' && !Array.isArray(value) &&
      (Array.isArray(value.coding) || typeof value.text === 'string');
  }

  function isCoding(value: any): boolean {
    return isCodeableConcept(value) || Array.isArray(value) && value.every(isCodeableConcept);
  }

  function isSimpleValue(value: any): boolean {
    return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
  }

  const isDateString = (value: unknown) =>
    typeof value === 'string' && (DATE_PATTERN.test(value) || YEAR_PATTERN.test(value));

  function isPeriod(value: any): boolean {
    return !!value && typeof value === 'object' && !Array.isArray(value) &&
      (isDateString(value.start) || isDateString(value.end));
  }

  function isDateValue(key: string, value: unknown): boolean {
    if (typeof value === 'string') {
      return DATE_PATTERN.test(value) || (YEAR_PATTERN.test(value) && /Date(Time)?$/.test(key));
    }
    return isPeriod(value);
  }

  function humanize(key: string): string {
    return key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
  }

  // Handles Patient/Practitioner/RelatedPerson-style HumanName arrays as well as
  // Location/Organization-style plain string names
  function resolveName(value: any): string | undefined {
    if (!value) return undefined;
    const entry = Array.isArray(value) ? value[0] : value;
    if (!entry) return undefined;
    if (typeof entry === 'string') return entry;
    if (typeof entry.text === 'string') return entry.text;
    const parts = [entry.prefix, entry.given, entry.family].flat().filter(Boolean);
    return parts.length > 0 ? parts.join(' ') : undefined;
  }

  let status: string | undefined;
  let statusShown = false;
  let title: string | undefined;
  let titleConcept: any;
  let concept: any;
  let otherFields: Array<[string, string | number | boolean]> = [];
  // Every top-level field holding a date or period, in the resource's own order
  let dateFields: Array<{ key: string, label: string, period: boolean }> = [];

  $: if (resource) {
    const r: any = resource;

    status = typeof r.status === 'string' ? r.status : undefined;

    const name = resolveName(r.name);
    // A field like vaccineCode/medicationCodeableConcept/valueCodeableConcept identifies the
    // resource as strongly as a name would, so it's shown the same way when there's no name
    const codeField = !name
      ? Object.keys(r).find((k) => k !== 'resourceType' && k.toLowerCase().includes('code') && isCodeableConcept(r[k]))
      : undefined;
    titleConcept = codeField ? r[codeField] : undefined;
    title = name ?? (!titleConcept ? (r.title ?? r.description ?? undefined) : undefined);

    const conceptField = CONCEPT_FIELDS.find((f) => isCoding(r[f]));
    concept = conceptField ? (Array.isArray(r[conceptField]) ? r[conceptField] : [r[conceptField]]) : undefined;

    dateFields = Object.entries(r)
      .filter(([key, value]) => !NOISE_KEYS.has(key) && isDateValue(key, value))
      .map(([key, value]) => ({
        key,
        label: humanize(key.replace(CHOICE_SUFFIX, '')),
        period: typeof value === 'object'
      }));

    const excluded = new Set([
      ...NOISE_KEYS, 'status', 'title', 'description', 'identifier', 'name', conceptField, codeField,
      ...dateFields.map(({ key }) => key)
    ].filter(Boolean));
    otherFields = Object.entries(r).filter(([key, value]) => !excluded.has(key) && isSimpleValue(value)).slice(0, 6) as Array<[string, string | number | boolean]>;
  }

</script>

<div class="generic-resource">
  <!-- Empty and widthless unless the status is worth a badge -->
  <div class="d-flex flex-wrap align-items-center gap-1" class:mb-1={statusShown}>
    <StatusBadge {status} usual={GENERIC_STATUSES} bind:visible={statusShown} />
  </div>
  {#if title}
    {#if typeof(title) === 'string'}
      <div class="fw-bold">{title}</div>
    {:else}
      <CodeableConcept codeableConcept={title} />
    {/if}
  {:else if titleConcept}
    <CodeableConcept codeableConcept={titleConcept} />
  {:else if concept?.length > 0}
    {#each concept as c}
      <CodeableConcept codeableConcept={c} />
    {/each}
  {/if}
  {#if otherFields.length > 0}
    <ul class="list-unstyled mb-1">
      {#each otherFields as [key, value]}
        <li><FieldLabel>{humanize(key)}</FieldLabel> {value}</li>
      {/each}
    </ul>
  {/if}
  <!-- Date shows each field by its full name, a date or a period as its value holds -->
  {#each dateFields as { key, label, period } (key)}
    <DateLine {label} {period} fields={choiceDTFields(key, resource)} />
  {/each}
</div>
