<script lang="ts">
  import type { Resource } from 'fhir/r4';
  import type { ResourceTemplateParams } from '$lib/utils/types';
  import CodeableConcept from '$lib/components/resource-templates/CodeableConcept.svelte';
  import DateLine from '$lib/components/resource-templates/DateLine.svelte';
  import FieldLabel from '$lib/components/resource-templates/FieldLabel.svelte';
  import StatusBadge, { GENERIC_STATUSES } from '$lib/components/resource-templates/StatusBadge.svelte';
  import { choiceDTFields, getCodeLabel } from '$lib/utils/util';

  export let content: ResourceTemplateParams<Resource>; // Define a prop to pass the data to the component

  let resource: Resource;
  $: if (content) resource = content.resource;

  // Without a name or a code-like concept, the first of these present heads the resource instead
  const HEADLINE_CONCEPT_FIELDS = ['type', 'category', 'class'];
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

  // A bare Coding (e.g. Encounter.class), as opposed to a CodeableConcept that wraps codings. A
  // Quantity also has a system and code, but its value sets it apart.
  function isCoding(value: any): boolean {
    return !!value && typeof value === 'object' && !Array.isArray(value) &&
      !('coding' in value) && !('value' in value) &&
      (typeof value.code === 'string' || typeof value.display === 'string') &&
      (typeof value.system === 'string' || typeof value.display === 'string');
  }

  const isConceptValue = (value: any) => isCodeableConcept(value) || isCoding(value);

  // A field holding a concept, or a list of them (e.g. category, reasonCode, bodySite)
  function isConceptField(value: any): boolean {
    return Array.isArray(value) ? value.length > 0 && value.every(isConceptValue) : isConceptValue(value);
  }

  // The concepts a field holds as CodeableConcepts, so they all display alike
  const asConcepts = (value: any): any[] =>
    (Array.isArray(value) ? value : [value]).map((v) => (isCoding(v) ? { coding: [v] } : v));

  // A field whose concept is what the resource is about (code, vaccineCode, medicationCodeableConcept)
  const isCodeLike = (key: string) => key === 'code' || /(Code|CodeableConcept)$/.test(key);
  // A concept that is a status (clinicalStatus, verificationStatus), shown as a badge
  const isStatusLike = (key: string) => /Status$/.test(key);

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
  let additionalStatuses: Array<{ status: string | undefined; usual?: ReadonlySet<string> }> = [];
  let title: string | undefined;
  // The concepts heading the resource when it has no name or title
  let headlineConcepts: any[] = [];
  // Every other concept field, one labelled line each, in the resource's own order
  let conceptFields: Array<{ key: string, label: string, text: string }> = [];
  let otherFields: Array<[string, string | number | boolean]> = [];
  // Every top-level field holding a date or period, in the resource's own order
  let dateFields: Array<{ key: string, label: string, period: boolean }> = [];

  $: if (resource) {
    const r: any = resource;

    status = typeof r.status === 'string' ? r.status : undefined;

    const conceptKeys = Object.keys(r).filter((key) => !NOISE_KEYS.has(key) && isConceptField(r[key]));
    const statusKeys = conceptKeys.filter(isStatusLike);
    additionalStatuses = statusKeys.map((key) => {
      const concept = asConcepts(r[key])[0];
      return { status: concept?.coding?.[0]?.code ?? concept?.text, usual: GENERIC_STATUSES };
    });

    // A name heads the resource. Without one, a field like vaccineCode or medicationCodeableConcept
    // identifies the resource as strongly, then a title or description, then its type or category.
    const name = resolveName(r.name);
    const candidates = conceptKeys.filter((key) => !isStatusLike(key));
    const codeKey = !name ? candidates.find(isCodeLike) : undefined;
    // Only text heads it: a description can be a concept (Goal.description), shown as a line instead
    title = name ?? (!codeKey ? [r.title, r.description].find((v) => typeof v === 'string') : undefined);
    const headlineKey = codeKey ?? (!title ? HEADLINE_CONCEPT_FIELDS.find((key) => candidates.includes(key)) : undefined);
    headlineConcepts = headlineKey ? asConcepts(r[headlineKey]) : [];

    conceptFields = candidates
      .filter((key) => key !== headlineKey)
      .map((key) => ({
        key,
        // reasonCode reads "Reason", medicationCodeableConcept "Medication"; code stays "Code"
        label: humanize(key.replace(/(CodeableConcept|Code|Coding)$/, '')),
        text: [...new Set(asConcepts(r[key]).map(getCodeLabel).filter(Boolean))].join(', ')
      }))
      .filter(({ text }) => !!text);

    dateFields = Object.entries(r)
      .filter(([key, value]) => !NOISE_KEYS.has(key) && isDateValue(key, value))
      .map(([key, value]) => ({
        key,
        label: humanize(key.replace(CHOICE_SUFFIX, '')),
        period: typeof value === 'object'
      }));

    const excluded = new Set([
      ...NOISE_KEYS, 'status', 'title', 'description', 'identifier', 'name',
      ...conceptKeys, ...dateFields.map(({ key }) => key)
    ].filter(Boolean));
    otherFields = Object.entries(r).filter(([key, value]) => !excluded.has(key) && isSimpleValue(value)).slice(0, 6) as Array<[string, string | number | boolean]>;
  }

</script>

<div class="generic-resource">
  <!-- Empty and widthless unless the status is worth a badge -->
  <div class="d-flex flex-wrap align-items-center gap-1" class:mb-1={statusShown}>
    <StatusBadge {status} usual={GENERIC_STATUSES} additional={additionalStatuses} bind:visible={statusShown} />
  </div>
  {#if title}
    <div class="fw-bold">{title}</div>
  {:else}
    {#each headlineConcepts as concept}
      <CodeableConcept codeableConcept={concept} />
    {/each}
  {/if}
  {#if conceptFields.length > 0 || otherFields.length > 0}
    <ul class="list-unstyled mb-1">
      {#each conceptFields as { key, label, text } (key)}
        <li><FieldLabel>{label}</FieldLabel> {text}</li>
      {/each}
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
