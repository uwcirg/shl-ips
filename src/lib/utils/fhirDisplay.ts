/***
Readable descriptions of FHIR resources of any type, in words a patient can follow: concepts by
their text (never a system or code), dates, and plain values. Identifiers, extensions, meta,
narrative and ids are never included.

describeResource is the short form GenericResource shows for a type without its own template: a
heading, a few labelled lines and the dates. describeResourceDetails lists every readable field, for
a full view of one resource.

  const { title, headlineConcepts, conceptFields, otherFields, dateFields } = describeResource(resource, { maxOtherFields: 6 });
  const { fields, dateFields } = describeResourceDetails(resource, (reference) => getEntry(entries, reference));
***/

import type { CodeableConcept, Resource } from 'fhir/r4';
import { formatMoney } from '$lib/utils/util';
import { parseTypeId } from '$lib/utils/referenceIndex';

// Without a name or a code-like concept, the first of these present heads the resource instead
const HEADLINE_CONCEPT_FIELDS = ['type', 'category', 'class'];
// A FHIR date, dateTime or instant: a year and month at least, with optional day, time and zone
const DATE_PATTERN = /^\d{4}-\d{2}(-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?)?$/;
// A year alone is also a valid FHIR date, but too easily some other number, so it only counts in a
// field whose name says it is a date
const YEAR_PATTERN = /^\d{4}$/;
// The type suffix of a choice field (effectiveDateTime, onsetPeriod), left off its label
const CHOICE_SUFFIX = /(DateTime|Period|Instant)$/;
// A choice field holding a value (valueQuantity, medicationReference, onsetAge), whose type suffix
// is left off its label. Only these choice fields: a field like referenceRange keeps its whole name.
const VALUE_CHOICE = /^(value|onset|abatement|medication|occurrence|performed|deceased|reported|serviced|product|asNeeded|dose|rate|age|multipleBirth|used|allowed)(Quantity|SimpleQuantity|Range|Ratio|Money|Reference|Age|Duration|String|Boolean|Integer|Decimal)$/;
const NOISE_KEYS = new Set(['resourceType', 'id', 'meta', 'text', 'contained', 'extension', 'modifierExtension', 'implicitRules', 'language']);
// Concepts that are bookkeeping rather than clinical content (an identifier's type)
const SKIP_CONCEPT_KEYS = new Set(['identifier']);
// How many levels of backbone elements (reaction, participant, dosage, ...) are searched below a
// top-level field: enough for dosageInstruction.doseAndRate.type, without wandering far
const MAX_NESTED_DEPTH = 2;
// A web address or other identifier-like URI, which says nothing to a reader
const URI_PATTERN = /^(https?:|urn:|mailto:|data:)/i;
const URI_KEY = /(^url$|Uri$|Url$|Canonical$)/;

export interface ConceptField { key: string; label: string; text: string }
export interface DateField { key: string; label: string; period: boolean }
export interface OtherField { key: string; label: string; value: string | number | boolean }
export interface DetailField { key: string; label: string; text: string }

export interface ResourceDescription {
  status?: string;
  // The codes of status concepts (clinicalStatus, verificationStatus), shown beside status
  additionalStatuses: Array<string | undefined>;
  // A name, title or description heading the resource
  title?: string;
  // The concepts heading the resource when it has no title
  headlineConcepts: CodeableConcept[];
  // Every other concept field, top-level or nested in a backbone element, one labelled line each,
  // in the resource's own order
  conceptFields: ConceptField[];
  // Plain strings, numbers and booleans not shown elsewhere
  otherFields: OtherField[];
  // Every top-level field holding a date or period, in the resource's own order
  dateFields: DateField[];
}

export interface ResourceDetailsDescription {
  // Every readable field other than dates, one labelled line each, in the resource's own order
  fields: DetailField[];
  dateFields: DateField[];
}

// Finds the resource a reference points at, if it is at hand
export type ReferenceResolver = (reference: string) => Resource | undefined;

const isObject = (value: any) => !!value && typeof value === 'object' && !Array.isArray(value);

function isCodeableConcept(value: any): boolean {
  return isObject(value) && (Array.isArray(value.coding) || typeof value.text === 'string');
}

// A bare Coding (e.g. Encounter.class), as opposed to a CodeableConcept that wraps codings. A
// Quantity also has a system and code, but its value sets it apart.
function isCoding(value: any): boolean {
  return isObject(value) &&
    !('coding' in value) && !('value' in value) &&
    (typeof value.code === 'string' || typeof value.display === 'string') &&
    (typeof value.system === 'string' || typeof value.display === 'string');
}

const isConceptValue = (value: any) => isCodeableConcept(value) || isCoding(value);

// A field holding a concept, or a list of them (e.g. category, reasonCode, bodySite)
function isConceptField(value: any): boolean {
  return Array.isArray(value) ? value.length > 0 && value.every(isConceptValue) : isConceptValue(value);
}

// What a concept says in words: its text, else a coding's display. A bare system and code means
// nothing to a reader, so a concept with only those has no text and isn't shown.
const conceptText = (concept: any): string | undefined =>
  concept?.text || concept?.coding?.find((coding: any) => coding.display)?.display || undefined;

// The concepts a field holds as CodeableConcepts, so they all display alike
const asConcepts = (value: any): any[] =>
  (Array.isArray(value) ? value : [value]).map((v) => (isCoding(v) ? { coding: [v] } : v));

const hasText = (value: any) => asConcepts(value).some(conceptText);

// A field whose concept is what the resource is about (code, vaccineCode, medicationCodeableConcept)
const isCodeLike = (key: string) => key === 'code' || /(Code|CodeableConcept)$/.test(key);
// A concept that is a status (clinicalStatus, verificationStatus)
const isStatusLike = (key: string) => /Status$/.test(key);

function isSimpleValue(value: any): boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

const isDateString = (value: unknown) =>
  typeof value === 'string' && (DATE_PATTERN.test(value) || YEAR_PATTERN.test(value));

function isPeriod(value: any): boolean {
  return isObject(value) && (isDateString(value.start) || isDateString(value.end));
}

function isDateValue(key: string, value: unknown): boolean {
  if (typeof value === 'string') {
    return DATE_PATTERN.test(value) || (YEAR_PATTERN.test(value) && /Date(Time)?$/.test(key));
  }
  return isPeriod(value);
}

// A field name as a label: onsetAge reads "Onset Age"
export function humanize(key: string): string {
  return key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}

// reasonCode reads "Reason", medicationCodeableConcept "Medication"; code stays "Code"
const conceptLabel = (key: string) => humanize(key.replace(/(CodeableConcept|Code|Coding)$/, ''));

// A code as words: entered-in-error reads "Entered in error"
const codeAsWords = (code: string) => code.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase());

type ConceptLine = { label: string, texts: Set<string> };

function addConcepts(lines: Map<string, ConceptLine>, path: string[], value: any) {
  const id = path.join('.');
  // Labelled by the innermost field alone: reaction[].manifestation reads "Manifestation"
  const line = lines.get(id) ?? { label: conceptLabel(path[path.length - 1]), texts: new Set<string>() };
  asConcepts(value).map(conceptText).filter((text): text is string => !!text).forEach((text) => line.texts.add(text));
  lines.set(id, line);
}

// Concepts inside the backbone elements under a field, e.g. reaction[].manifestation. Every
// element of a list adds to one line per path, so all of a resource's reaction manifestations
// read as one "Manifestation" line.
function collectNestedConcepts(value: any, path: string[], depth: number, lines: Map<string, ConceptLine>) {
  for (const element of Array.isArray(value) ? value : [value]) {
    if (!isObject(element) || isConceptValue(element)) continue;
    for (const [key, child] of Object.entries(element)) {
      if (NOISE_KEYS.has(key) || SKIP_CONCEPT_KEYS.has(key) || isStatusLike(key)) continue;
      if (isConceptField(child)) {
        addConcepts(lines, [...path, key], child);
      } else if (depth < MAX_NESTED_DEPTH && child && typeof child === 'object') {
        collectNestedConcepts(child, [...path, key], depth + 1, lines);
      }
    }
  }
}

const conceptLines = (lines: Map<string, ConceptLine>): ConceptField[] =>
  [...lines]
    .map(([key, { label, texts }]) => ({ key, label, text: [...texts].join(', ') }))
    .filter(({ text }) => !!text);

// Handles Patient/Practitioner/RelatedPerson-style HumanName arrays as well as
// Location/Organization-style plain string names
export function resolveName(value: any): string | undefined {
  if (!value) return undefined;
  const entry = Array.isArray(value) ? value[0] : value;
  if (!entry) return undefined;
  if (typeof entry === 'string') return entry;
  if (typeof entry.text === 'string') return entry.text;
  const parts = [entry.prefix, entry.given, entry.family].flat().filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : undefined;
}

function dateFieldsOf(r: any): DateField[] {
  return Object.entries(r)
    .filter(([key, value]) => !NOISE_KEYS.has(key) && isDateValue(key, value))
    .map(([key, value]) => ({
      key,
      label: humanize(key.replace(CHOICE_SUFFIX, '')),
      period: typeof value === 'object'
    }));
}

/**
 * The short description of a resource GenericResource shows: a status, a heading (its name, else
 * the concept it is about, else a title, description, type or category), its other concepts, a few
 * plain values (at most maxOtherFields), and its dates.
 */
export function describeResource(resource: Resource, options: { maxOtherFields?: number } = {}): ResourceDescription {
  const r: any = resource;

  const status = typeof r.status === 'string' ? r.status : undefined;

  const conceptKeys = Object.keys(r).filter((key) => !NOISE_KEYS.has(key) && isConceptField(r[key]));
  const additionalStatuses = conceptKeys.filter(isStatusLike).map((key) => {
    const concept = asConcepts(r[key])[0];
    return concept?.coding?.[0]?.code ?? concept?.text;
  });

  // A name heads the resource. Without one, a field like vaccineCode or medicationCodeableConcept
  // identifies the resource as strongly, then a title or description, then its type or category.
  const name = resolveName(r.name);
  // Only a concept with words can head the resource
  const candidates = conceptKeys.filter((key) => !isStatusLike(key) && hasText(r[key]));
  const codeKey = !name ? candidates.find(isCodeLike) : undefined;
  // Only text heads it: a description can be a concept (Goal.description), shown as a line instead
  const title = name ?? (!codeKey ? [r.title, r.description].find((v) => typeof v === 'string') : undefined);
  const headlineKey = codeKey ?? (!title ? HEADLINE_CONCEPT_FIELDS.find((key) => candidates.includes(key)) : undefined);
  const headlineConcepts = headlineKey ? asConcepts(r[headlineKey]).filter(conceptText) : [];

  const lines = new Map<string, ConceptLine>();
  for (const key of Object.keys(r)) {
    if (NOISE_KEYS.has(key) || SKIP_CONCEPT_KEYS.has(key) || isStatusLike(key) || key === headlineKey) continue;
    if (isConceptField(r[key])) {
      addConcepts(lines, [key], r[key]);
    } else if (r[key] && typeof r[key] === 'object') {
      collectNestedConcepts(r[key], [key], 1, lines);
    }
  }
  const conceptFields = conceptLines(lines);

  const dateFields = dateFieldsOf(r);

  const excluded = new Set([
    ...NOISE_KEYS, 'status', 'title', 'description', 'identifier', 'name',
    ...conceptKeys, ...dateFields.map(({ key }) => key)
  ]);
  const otherFields = Object.entries(r)
    .filter(([key, value]) => !excluded.has(key) && isSimpleValue(value))
    .slice(0, options.maxOtherFields ?? Infinity)
    .map(([key, value]) => ({ key, label: humanize(key), value: value as string | number | boolean }));

  return { status, additionalStatuses, title, headlineConcepts, conceptFields, otherFields, dateFields };
}

// A Quantity (or Age, Duration, SimpleQuantity) as text, with its unit's name rather than its code
function quantityText(value: any): string | undefined {
  if (!isObject(value) || typeof value.value !== 'number') return undefined;
  if (typeof value.currency === 'string') return formatMoney(value);
  return [value.comparator, value.value, value.unit].filter((part) => part !== undefined && part !== '').join(' ');
}

function rangeText(value: any): string | undefined {
  if (!isObject(value) || !('low' in value || 'high' in value)) return undefined;
  const low = quantityText(value.low);
  const high = quantityText(value.high);
  if (low && high) return `${low} to ${high}`;
  if (low) return `At least ${low}`;
  if (high) return `At most ${high}`;
  return undefined;
}

function ratioText(value: any): string | undefined {
  if (!isObject(value) || !('numerator' in value || 'denominator' in value)) return undefined;
  const numerator = quantityText(value.numerator);
  const denominator = quantityText(value.denominator);
  return numerator && denominator ? `${numerator} per ${denominator}` : numerator;
}

// A Reference, by a reference or a display alone. A display alone also looks like a Coding (which
// describeResource takes it for), so one with a system or code is left as a Coding.
const isReference = (value: any) =>
  isObject(value) && (
    typeof value.reference === 'string' ||
    (typeof value.display === 'string' && !('system' in value) && !('code' in value))
  );
const isReferenceField = (value: any) =>
  Array.isArray(value) ? value.length > 0 && value.every(isReference) : isReference(value);

// What a reference points at, in words: its display, else the name, title or concept of the
// resource it points at. Undefined for the patient, whom every resource is about anyway.
function referenceText(value: any, resolve?: ReferenceResolver): string | undefined {
  const target = typeof value.reference === 'string' ? resolve?.(value.reference) : undefined;
  const targetType = target?.resourceType ?? (typeof value.reference === 'string' ? parseTypeId(value.reference)?.[0] : undefined) ?? value.type;
  if (targetType === 'Patient') return undefined;
  if (typeof value.display === 'string' && value.display) return value.display;
  if (!target) return undefined;
  const t: any = target;
  return resolveName(t.name) ?? (typeof t.title === 'string' ? t.title : undefined) ?? conceptText(t.code) ?? conceptText(t.type?.[0] ?? t.type);
}

// A value other than a concept or a date as text, or undefined when it has nothing to say
function valueText(key: string, value: any, resolve?: ReferenceResolver): string | undefined {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') {
    return value && !URI_PATTERN.test(value) && !URI_KEY.test(key) ? value : undefined;
  }
  if (Array.isArray(value)) {
    const texts = value.map((element) => valueText(key, element, resolve)).filter((text): text is string => !!text);
    return texts.length > 0 ? [...new Set(texts)].join(', ') : undefined;
  }
  if (!isObject(value)) return undefined;
  if (isReference(value)) return referenceText(value, resolve);
  return quantityText(value) ?? rangeText(value) ?? ratioText(value);
}

/**
 * Every readable field of a resource, one labelled line each, in the resource's own order, plus
 * its dates: its name, title and description, statuses, concepts (including those nested in
 * backbone elements), quantities, ranges, ratios and amounts of money with their units, what it
 * refers to (by display, or by the name, title or concept of the resource resolve finds for it),
 * and plain values, with yes/no for booleans. Concepts show their text only, never a system or
 * code; references to the patient, web addresses, identifiers, extensions and ids are left out.
 */
export function describeResourceDetails(resource: Resource, resolve?: ReferenceResolver): ResourceDetailsDescription {
  const r: any = resource;
  const dateFields = dateFieldsOf(r);
  const dateKeys = new Set(dateFields.map(({ key }) => key));
  const fields: DetailField[] = [];

  for (const [key, value] of Object.entries(r)) {
    if (NOISE_KEYS.has(key) || key === 'identifier' || dateKeys.has(key)) continue;
    if (key === 'name') {
      const name = resolveName(value);
      if (name) fields.push({ key, label: 'Name', text: name });
    } else if (key === 'status' && typeof value === 'string') {
      fields.push({ key, label: 'Status', text: codeAsWords(value) });
    } else if (isConceptField(value) && !isReferenceField(value)) {
      const lines = new Map<string, ConceptLine>();
      addConcepts(lines, [key], value);
      fields.push(...conceptLines(lines));
    } else {
      const text = valueText(key, value, resolve);
      if (text) {
        fields.push({ key, label: humanize(key.replace(VALUE_CHOICE, '$1')), text });
      } else if (value && typeof value === 'object' && !isReferenceField(value)) {
        const lines = new Map<string, ConceptLine>();
        collectNestedConcepts(value, [key], 1, lines);
        fields.push(...conceptLines(lines));
      }
    }
  }
  return { fields, dateFields };
}
