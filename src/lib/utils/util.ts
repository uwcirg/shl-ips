import * as jose from 'jose';
import * as pako from 'pako';
import issuerKeys from '$lib/utils/issuer.private.jwks.json';
import type { Bundle, BundleEntry, CodeableConcept, Composition, Extension, Identifier, Money, Patient, Resource } from 'fhir/r4';
import type { UserDemographics, DateTimeFields, SHCFile } from '$lib/utils/types';

export const base64url = jose.base64url;

export function randomStringWithEntropy(entropy = 32): string {
  const b = new Uint8Array(entropy);
  crypto.getRandomValues(b);
  return base64url.encode(b);
}

export async function base64toBlob(base64:string, type="application/octet-stream") {
  let result = await fetch(`data:${type};base64,${base64}`);
  return window.URL.createObjectURL(await result.blob());
}

export function copyOf(a: any) {
  return JSON.parse(JSON.stringify(a));
}

export function getUniqueResourceObject(template: Resource) {
  const resource = JSON.parse(JSON.stringify(template));
  resource.id = crypto.randomUUID();
  return resource;
}

const DATE_PRECISION = {
  "time": 4,
  "day": 3,
  "month": 2,
  "year": 1
}

function isISODate(date: string) {
  return date.match(/^(?:\d{4}|\d{4}-\d{2}|\d{4}-\d{2}-\d{2}|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+\-]\d{2}:\d{2})?)$/);
}

export function handlePartialISODate(dateStr?: string): { date: Date, precision: number } | null {
  if (!dateStr) { return null; }
  // Check for valid ISO date format
  if (!isISODate(dateStr)) {
    return null;
  }

  let precision: number | null = null;

  if (dateStr.match(/T\d{2}:\d{2}/)) {
    precision = DATE_PRECISION.time;
  } else {
    // Add time if missing
    dateStr = `${dateStr}T00:00:00`;
    // Handle partial ISO dates
    const yearMatch = /^\d{4}/;                 // "2023"
    const yearMonthMatch = /^\d{4}-\d{2}/;      // "2023-05"
    const fullDateMatch = /^\d{4}-\d{2}-\d{2}/; // "2023-05-10"
    if (yearMatch.test(dateStr)) {
      precision = DATE_PRECISION.year;
    }
    if (yearMonthMatch.test(dateStr)) {
      precision = DATE_PRECISION.month;
    }
    if (fullDateMatch.test(dateStr)) {
      precision = DATE_PRECISION.day;
    }
    if (!precision) {
      return null;
    }
  }
  try {
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) {
      return null;
    }
    return {date, precision};
  } catch (e) {
    console.error(e);
    return null;
  }
}

// Return a Date object from a string (partial ISO or full-date format)
export function normalizeDateString(dateStr?: string): { date: Date, precision: number } | null {
  if (!dateStr) { return null; }
  try {
    const normalizedDate = handlePartialISODate(dateStr);
    if (normalizedDate !== null) {
      return normalizedDate;
    }
    // See if non-ISO date can be parsed
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) {
      return null;
    }
    let precision = DATE_PRECISION.year;
    return {date, precision};
  } catch (e) {
    return null;
  }
}

/**
 * Convert Age/unit → estimated date if birthDate is known
 */
function deriveDateFromAge(ageObj: { value: number, unit: any}, birthDateStr: string): { date: Date, precision: number } | null {
  let birth = new Date(birthDateStr);
  if (isNaN(birth.getTime())) return null;

  const { value, unit } = ageObj;
  const numeric = Number(value);
  if (isNaN(numeric)) return null;

  let result = new Date(birth);

  // A bare "YYYY-MM-DD" birthDateStr is parsed above as UTC midnight (per the Date Time
  // String spec), so the offset/set calls below must stay in UTC too — mixing in local-time
  // getFullYear()/setMonth()/etc. would shift the result by a day in timezones behind UTC.
  if (unit.toLowerCase().startsWith("year") || unit.toLowerCase() === "a") {
    result.setUTCFullYear(result.getUTCFullYear() + numeric);
    return { date: result, precision: DATE_PRECISION.year };
  }
  if (unit.toLowerCase().startsWith("month") || unit.toLowerCase() === "mo") {
    result.setUTCMonth(result.getUTCMonth() + numeric);
    return { date: result, precision: DATE_PRECISION.month };
  }
  if (unit.toLowerCase().startsWith("week") || unit.toLowerCase() === "wk") {
    result.setUTCDate(result.getUTCDate() + numeric * 7);
    return { date: result, precision: DATE_PRECISION.day };
  }
  if (unit.toLowerCase().startsWith("day") || unit.toLowerCase() === "d") {
    result.setUTCDate(result.getUTCDate() + numeric);
    return { date: result, precision: DATE_PRECISION.day };
  }

  return null;
}


// Helper function to format dates as "dd-MMM-yyyy" to the known precision
export function formatDate(dateStr?: string) {
  if (!dateStr) { return "??"; }
  
  // Handle partial dates
  let options: Intl.DateTimeFormatOptions = {};
  try {
    const normalizedDate = normalizeDateString(dateStr);
    if (normalizedDate === null) {
      return dateStr;
    }
    switch (normalizedDate.precision) {
      // Falls through, less precise values get fewer formatting options added
      case DATE_PRECISION.time:
      case DATE_PRECISION.day:
        options.day = '2-digit';
      case DATE_PRECISION.month:
        options.month = 'short';
      case DATE_PRECISION.year:
        options.year = 'numeric';
        break;
      case null:
        return dateStr;
    }
    let result = normalizedDate.date.toLocaleDateString('en-GB', options);
    return result;
  } catch (e) {
    return dateStr;
  }
}

function lowerCaseFirst(s: string) {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

export function hasChoiceDTField(prefix: string, resource: Resource): boolean {
  return Object.keys(resource).some(k => k.startsWith(prefix));
}

// The field an Observation or DiagnosticReport is dated by: when it was effective (effective[x]),
// else when it was issued
export function effectiveDateField(resource: Resource | undefined): 'effective' | 'issued' | undefined {
  if (!resource) return undefined;
  if (hasChoiceDTField('effective', resource)) return 'effective';
  if ((resource as { issued?: string }).issued) return 'issued';
  return undefined;
}

export function choiceDTFields(prefix: string, resource: Resource): DateTimeFields {
  if (!resource  || !prefix) return {};
  if (resource[prefix]) {
    let datatype;
    if (typeof resource[prefix] === 'string') {
      datatype = "string";
    } else if  (resource[prefix].code) {
      datatype = "codeableConcept";
    } else if (resource[prefix].start || resource[prefix].end) {
      datatype = "period";
    } else if (resource[prefix].high || resource[prefix].low) {
      datatype = "range";
    } else if (resource[prefix].value && resource[prefix].unit === "a") {
      datatype = "age";
    } else if (resource[prefix].value) {
      datatype = "duration";
    }
    if (datatype) {
      return { [datatype]: resource[prefix] };
    } else {
      return {};
    }
  }

  if (!hasChoiceDTField(prefix, resource)) return null;
  const prefixedFields = Object.keys(resource).filter(k => k.startsWith(prefix));
  const fields: DateTimeFields = prefixedFields.reduce((acc: DateTimeFields, k: string) => {
    acc[lowerCaseFirst(k.replace(prefix, ''))] = resource[k];
    return acc;
  }, {});
  return fields;
}

export function getFHIRDateAndPrecision(resource: Resource, prefix: string, patientBirthDate?: string): { date: Date, precision: number } | null {
  const fields = choiceDTFields(prefix, resource);
  if (!fields) return null;
  // Case: plain string date
  let val = fields.dateTime || fields.date || fields.string;
  if (val) {
    const result = normalizeDateString(val);
    if (result) return result;
  }

  val = fields.period || fields.age || fields.range || fields.duration;
  if (!val) return null;
  // Case: Period → start > end
  if (val.start) {
    const result = normalizeDateString(val.start);
    if (result) return result;
  }
  if (val.end) {
    const result = normalizeDateString(val.end);
    if (result) return result;
  }
  // Case: Age → convert if birth date known
  if (val.value && val.unit && patientBirthDate) {
    const result = deriveDateFromAge(val, patientBirthDate);
    if (result) return result;
    return null;
  }
  // Case: Range → approximate midpoint if birth date known & units match
  if (val.low?.value && val.high?.value && val.low.unit === val.high.unit) {
    if (patientBirthDate) {
      const avgAge = {
        value: (val.low.value + val.high.value) / 2,
        unit: val.low.unit,
      };
      const result = deriveDateFromAge(avgAge, patientBirthDate);
      if (result?.precision === DATE_PRECISION.year && val.high.value - val.low.value > 1) {
        result.precision = 1 / (val.high.value - val.low.value);
      };
      if (result) return result;
    }
    return null;
  }
  return null;
}

// One line of text for a CodeableConcept: its text, else the first coding display, else the
// first code. Empty when it has none.
export function getCodeLabel(cc?: CodeableConcept): string {
  return cc?.text ?? cc?.coding?.find(c => c.display)?.display ?? cc?.coding?.[0]?.code ?? '';
}

// An amount of money as text: dollars with cents for USD (or no currency), else the value and its
// currency code. Empty when there is no value.
export function formatMoney(amount: Money | undefined): string {
  if (amount?.value === undefined) return '';
  return !amount.currency || amount.currency === 'USD'
    ? `$${amount.value.toFixed(2)}`
    : `${amount.value} ${amount.currency}`;
}

// The type and id a relative or absolute reference points at, ignoring any version, e.g.
// "Medication/123" or "https://example.org/fhir/Medication/123/_history/2" -> ["Medication", "123"].
// Undefined for a reference with no type, such as "urn:uuid:..." or a contained "#id".
function referenceTypeId(reference: string): [string, string] | undefined {
  const match = reference.match(/(?:^|\/)([A-Z][A-Za-z]+)\/([^/]+)(?:\/_history\/[^/]+)?$/);
  return match ? [match[1], match[2]] : undefined;
}

// Finds the resource a reference points at among a set of entries, e.g. a Composition.section.entry
// in a Bundle. An entry matches when its fullUrl is the reference or names the same type and id, or
// when its resource has that type and id. Matching is exact: a reference never matches a resource of
// another type, or one whose id merely contains the referenced id.
export function getEntry(entries: Array<BundleEntry>, reference: string) {
  if (!entries || !reference) {
    return undefined;
  }
  const typeId = referenceTypeId(reference);
  const sameTypeId = (other: [string, string] | undefined) =>
    !!typeId && !!other && other[0] === typeId[0] && other[1] === typeId[1];

  const byFullUrl = entries.find(entry =>
    entry.fullUrl && (entry.fullUrl === reference || sameTypeId(referenceTypeId(entry.fullUrl)))
  );
  if (byFullUrl) {
    return byFullUrl.resource;
  }
  const byResource = typeId && entries.find(entry =>
    sameTypeId(entry.resource && [entry.resource.resourceType, entry.resource.id ?? ''])
  );
  if (byResource) {
    return byResource.resource;
  }
  console.log(`missing reference ${reference}`);
  return undefined;
};

export function download(filename:string, text:string) {
  var element = document.createElement('a');
  element.setAttribute('href', 'data:text/plain;charset=utf-8,' + encodeURIComponent(text));
  element.setAttribute('download', filename);

  element.style.display = 'none';
  document.body.appendChild(element);

  element.click();

  document.body.removeChild(element);
}

/**
 * Fetches every page of a paged search (such as $everything) by following next links, and returns
 * all of its resources. onPage, if given, is called with each page's resources as it arrives.
 */
export async function fetchEverything(
  reqUrl: string,
  options: RequestInit,
  onPage?: (resources: Resource[]) => void
): Promise<Resource[]> {
  const collected: Resource[] = []; // all resources from all pages

  // First request URL
  let url = reqUrl;

  while (url) {
    const response = await fetch(url, options);

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`FHIR request failed: ${response.status} ${errText}`);
    }

    const bundle = await response.json();

    const pageResources: Resource[] = (bundle.entry ?? []).map(e => e.resource);
    collected.push(...pageResources);
    onPage?.(pageResources);

    // Find the next link if pagination is present
    const nextLink = bundle.link?.find(l => l.relation === "next");
    if (nextLink?.url.startsWith("http://")) {
      url = nextLink.url.replace("http://", "https://");
    } else {
      url = nextLink?.url || null; // continue if exists, otherwise stop
    }
  }

  return collected;
}

// The type and id a reference names on serverBase: a relative reference ("Medication/123"), with
// or without a version ("Medication/123/_history/2"), or an absolute one under serverBase.
// Undefined for anything else, e.g. a contained "#id", a "urn:uuid:..." or another server's URL.
function serverReferenceTarget(reference: string, serverBase: string): { type: string, id: string } | undefined {
  const base = serverBase.replace(/\/+$/, '');
  let path = reference;
  if (base && reference.startsWith(`${base}/`)) {
    path = reference.slice(base.length + 1);
  }
  const match = path.match(/^([A-Z][A-Za-z]+)\/([A-Za-z0-9\-.]+)(?:\/_history\/[^/]+)?$/);
  return match ? { type: match[1], id: match[2] } : undefined;
}

// Every "reference" string in a resource, however deeply nested
function collectReferenceStrings(node: unknown, found: string[] = []): string[] {
  if (Array.isArray(node)) {
    node.forEach((item) => collectReferenceStrings(item, found));
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === 'reference' && typeof value === 'string') {
        found.push(value);
      } else {
        collectReferenceStrings(value, found);
      }
    }
  }
  return found;
}

/**
 * The resources that the given resources reference on serverBase but that aren't among them, as
 * ids by resource type, e.g. { Medication: Set { '123', '456' } }. Used to fetch what a
 * Patient/$everything left out. References to Patients are left out, since they would reach
 * other patients' records (e.g. a master patient's links), as are references that aren't to
 * serverBase (see serverReferenceTarget).
 */
export function missingReferenceTargets(resources: Resource[], serverBase: string): Map<string, Set<string>> {
  const present = new Set(resources.map((resource) => `${resource.resourceType}/${resource.id}`));
  const missing = new Map<string, Set<string>>();
  for (const resource of resources) {
    for (const reference of collectReferenceStrings(resource)) {
      const target = serverReferenceTarget(reference, serverBase);
      if (!target || target.type === 'Patient' || present.has(`${target.type}/${target.id}`)) continue;
      if (!missing.has(target.type)) missing.set(target.type, new Set());
      missing.get(target.type)!.add(target.id);
    }
  }
  return missing;
}

export function getReferences(resourceContent: any, references: any[] | undefined=undefined): string[]{
  let referenceFieldKey = "reference";
  if (references === undefined) {
    references = [];
  }
  if (typeof resourceContent === "object") {
    for (let k in resourceContent) {
      if (k !== "subject" && k !== "patient") {
        if (k === referenceFieldKey && references !== undefined) {
          references.push(resourceContent[k]);
        } else {
          references = getReferences(resourceContent[k], references);
        }
      } 
    }
  }
  return references;
}

export const PATIENT_REFERENCE_FIELDS = ["subject", "patient", "beneficiary", "policyHolder"] as const;

export function assignPatientReference(resource: Resource, patientReference: string) {
  for (const field of PATIENT_REFERENCE_FIELDS) {
    if (field in resource) {
      (resource as any)[field] = { reference: patientReference };
    }
  }
}

export function isIPSBundle(bundle: Bundle): boolean {
  let composition = bundle?.entry?.find(entry => entry.resource?.resourceType === "Composition")?.resource as Composition;
  return (
    bundle !== undefined
    && bundle.resourceType === "Bundle"
    && bundle.type === "document"
    && composition !== undefined
    && composition.type?.coding?.[0]?.system === "http://loinc.org"
    && composition.type?.coding?.[0]?.code === "60591-5"
  );
}

export function getEntriesFromIPS(ips: Bundle): BundleEntry[] | undefined {
  let entries = ips.entry;
  if (!entries) return;
  let newEntries = [] as BundleEntry[];
  entries.forEach((entry: BundleEntry) => {
      if (!entry.resource) return;
      if (entry.resource.resourceType == 'Composition') return;
      if (JSON.stringify(entry.resource).includes("http://hl7.org/fhir/uv/ips/CodeSystem/absent-unknown-uv-ips")) return;
      if ('extension' in entry.resource && entry.resource.extension) {
          entry.resource.extension = entry.resource.extension.filter(function(item) {
              return item.url !== "http://hl7.org/fhir/StructureDefinition/narrativeLink";
          })
      }
      newEntries.push(entry.resource);
  });
  return newEntries;
}

export function isSHCFile(object: any): object is SHCFile {
  return 'verifiableCredential' in object;
}

const exampleSigningKey = jose.importJWK(issuerKeys.keys[0]);
export async function signJws(payload: unknown) {
  const fields = { zip: 'DEF', alg: 'ES256', kid: issuerKeys.keys[0].kid };
  const body = pako.deflateRaw(
    JSON.stringify({
      iss: 'https://spec.smarthealth.cards/examples/issuer',
      nbf: new Date().getTime() / 1000,
      vc: {
        type: ['https://smarthealth.cards#health-card'],
        credentialSubject: {
          fhirVersion: '4.0.1',
          fhirBundle: payload
        }
      }
    })
  );

  const signed = new jose.CompactSign(body)
  .setProtectedHeader(fields)
  .sign(await exampleSigningKey);
  return signed;
}

export async function packageSHC(content:SHCFile | Bundle | undefined): Promise<SHCFile> {
  if (content != undefined && isSHCFile(content) && content.verifiableCredential) {
    return content;
  }

  const shc = await signJws(content);

  return { verifiableCredential: [shc] };
}

// Utility function to validate a URL
export function isValidUrl(url: string) {
  try {
      new URL(url);
      return true;
  } catch (e) {
      return false;
  }
}

// TODO: figure something else out if more search params need to be saved, or other pages/applications need it.
export function clearURLOfParams(url: URL) {
  if (!url) return url;
  let params = url.searchParams;
  let newParams = new URLSearchParams();
  if (params.has('shlid')) {
    newParams.set('shlid', params.get('shlid')!);
  }
  url.search = newParams.toString();
  return url;
}

export function getDemographicsFromPatient(patient: Patient): UserDemographics {
  let demographics: UserDemographics = {
    first: patient.name?.[0].given?.[0],
    last: patient.name?.[0].family,
    dob: patient.birthDate,
    gender: patient.gender,
    mrn: patient.identifier?.find((i) => i.type?.coding?.[0].code === 'MR')?.value,
    phone: patient.telecom?.find((t) => t.system === 'phone')?.value,
    email: patient.telecom?.find((t) => t.system === 'email')?.value,
    address1: patient.address?.[0].line?.[0],
    address2: patient.address?.[0].line?.slice(1).join(' '),
    city: patient.address?.[0].city,
    state: patient.address?.[0].state,
    zip: patient.address?.[0].postalCode,
    country: patient.address?.[0].country,
    culture: patient.extension?.find((e) => e.url === 'http://healthintersections.com.au/fhir/StructureDefinition/patient-cultural-background')?.valueString,
    community: patient.extension?.find((e) => e.url === 'http://hl7.org.au/fhir/StructureDefinition/community-affiliation')?.valueString,
    pronouns: patient.extension?.find((e) => e.url === 'http://hl7.org/fhir/StructureDefinition/individual-pronouns')?.valueCodeableConcept?.coding?.[0],
    sexCharacteristics: patient.extension?.find((e) => e.url === 'http://hl7.org.au/fhir/StructureDefinition/sex-characteristic-variation')?.valueCodeableConcept?.coding?.[0],
    religion: patient.extension?.find((e) => e.url === 'http://hl7.org/fhir/StructureDefinition/patient-religion')?.valueCodeableConcept?.coding?.[0],
    preferredLanguage: patient.communication?.find((e) => e.preferred)?.language?.text,
    languages: patient.communication?.filter((e) => !e.preferred).map((e) => e.language.text).join(', '),
  };
  return Object.fromEntries(Object.entries(demographics).filter(([_, v]) => v)); // don't return empty fields
}

/**
 * The first name to address the user by: the one they entered in About Me, then the one from
 * their account login, then their username. Empty when none is known.
 */
export function getFirstName(
  demographics: UserDemographics | null | undefined,
  profile: { given_name?: string; preferred_username?: string } | null | undefined
): string {
  return (
    demographics?.first?.trim() ||
    profile?.given_name?.trim() ||
    profile?.preferred_username?.trim() ||
    ''
  );
}

export function constructPatientResource (
  props: UserDemographics & { id?: string, customIdentifiers?: Identifier[], customExtensions?: Extension[] } = {},
  patient: Patient = { resourceType: 'Patient', active: true }
): Patient {
  if (props.id) {
    patient.id = props.id;
  }
  if (props.first || props.last) {
    patient.name = [ {} ];
    if (props.first) patient.name[0].given = [props.first];
    if (props.last) patient.name[0].family = props.last;
  }
  if (props.dob) {
    patient.birthDate = props.dob;
  }
  if (props.gender) {
    if (props.gender === 'male') {
      patient.gender = 'male';
    } else if (props.gender === 'female') {
      patient.gender = 'female';
    } else if (props.gender === 'non-binary' || props.gender === 'other') {
      patient.gender = 'other';
    } else {
      patient.gender = 'unknown';
    }
  }
  if (props.phone || props.email) {
    patient.telecom = [];
    if (props.phone) {
      patient.telecom.push({ system: 'phone', value: props.phone });
    }
    if (props.email) {
      patient.telecom.push({ system: 'email', value: props.email });
    }
  }
  if (props.preferredLanguage || props.languages) {
    patient.communication = [];
    if (props.preferredLanguage) {
      patient.communication.push({ preferred: true, language: { text: props.preferredLanguage } });
    }
    if (props.languages) {
      props.languages.forEach(lang => {
        patient.communication.push({ language: { text: lang } });
      });
    }
  }
  let identifiers: Identifier[] = [];
  if (props.mrn) {
    identifiers.push(
      {
        use: 'usual',
        type: {
          coding: [
            {
              system: 'http://terminology.hl7.org/CodeSystem/v2-0203',
              code: 'MR',
              display: 'Medical Record Number'
            }
          ],
          text: 'Medical Record Number'
        },
        system: 'http://hospital.smarthealthit.org',
        value: props.mrn
      });
  }

  if (props.customIdentifiers) {
    let identifiersToUpdate = patient.identifier ?? [];
    let newIdentifiers = [...props.customIdentifiers, ...identifiers];
    for (const newIdentifier of newIdentifiers) {
      identifiersToUpdate = identifiersToUpdate.filter((i) => i.system !== newIdentifier.system);
      identifiersToUpdate.push(newIdentifier);
    }
    identifiers = identifiersToUpdate;
  }
  if (identifiers.length > 0) {
    patient.identifier = identifiers;
  }

  if (props.address1 || props.address2 || props.city || props.state || props.zip || props.country) {
    patient.address = [{}];
    if (props.address1) patient.address[0].line = [props.address1];
    if (props.address2) patient.address[0].line = [...patient.address[0].line, props.address2];
    if (props.city) patient.address[0].city = props.city;
    if (props.state) patient.address[0].state = props.state;
    if (props.zip) patient.address[0].postalCode = props.zip;
    if (props.country) patient.address[0].country = props.country;
  }
  
  let extensions: Extension[] = [];
  if (props.religion) {
    extensions.push({
      "url" : "http://hl7.org/fhir/StructureDefinition/patient-religion",
      "valueCodeableConcept" : {
        "coding" : [ props.religion ]
      }
    });
  }
  if (props.culture) {
    extensions.push({
      "url" : "http://healthintersections.com.au/fhir/StructureDefinition/patient-cultural-background",
      "valueString" : props.culture
    });
  }
  if (props.community) {
    extensions.push({
      "url" : "http://hl7.org.au/fhir/StructureDefinition/community-affiliation",
      "valueString" : props.community
    });
  }
  if (props.pronouns) {
    extensions.push({
      "url" : "http://hl7.org/fhir/StructureDefinition/individual-pronouns",
      "valueCodeableConcept" : {
        "coding" : [ props.pronouns ]
      }
    });
  }
  if (props.sexCharacteristics) {
    extensions.push({
      "url" : "http://hl7.org.au/fhir/StructureDefinition/sex-characteristic-variation",
      "valueCodeableConcept" : {
        "coding" : [ props.sexCharacteristics ]
      }
    });
  }
  if (props.customExtensions) {
    let extensionsToUpdate = patient.extension ?? [];
    let newExtensions = [...props.customExtensions, ...extensions];
    for (const newExtension of newExtensions) {
      extensionsToUpdate = extensionsToUpdate.filter((i) => i.system !== newExtension.system);
      extensionsToUpdate.push(newExtension);
    }
    extensions = extensionsToUpdate;
  }
  if (extensions.length > 0) {
    patient.extension = extensions;
  }

  return patient;
}

export function buildPatientSearchQuery(
  props: UserDemographics = {},
  callback: Function = ((q: string) => q)
) {
  let query = "?_count=1&";
  query += 'active=true&';
  query += props.dob ? `birthdate=${props.dob}&` : '';
  query += props.first ? `given=${props.first}&` : '';
  query += props.last ? `family=${props.last}&` : '';
  query += props.gender ? `gender=${props.gender}&` : '';
  query += props.mrn ? `identifier=${props.mrn}&` : '';
  query += props.phone ? `phone=${props.phone}&` : '';
  query += props.email ? `email=${encodeURIComponent(props.email)}&` : '';
  query += props.address1 || props.address2 ? `address=${(props.address1+' '+props.address2).trim().replaceAll(' ', '+')}&` : '';
  query += props.city ? `address-city=${props.city}&` : '';
  query += props.state ? `address-state=${props.state}&` : '';
  query += props.zip ? `address-postalcode=${props.zip}&` : '';
  query = query.substring(0, query.length - 1);
  
  query = callback(query);
  return query;
}
