import { SYSTEM_BASE } from '$lib/config/systems';

/***
Patient annotations on resources: a flag saying a resource is incorrect or not relevant, and a
note for the patient's care team. Both live in the resource's meta, so they never change its
content. Helpers are in $lib/utils/resourceAnnotations.

Kept apart from $lib/config/config, which tests mock with only the constants they use, since
ResourceHelper reads the flag for every resource.
***/

// The flag: a meta.tag
export const USER_FLAG_SYSTEM = `${SYSTEM_BASE}/CodeSystem/wahealthsummary-user-flag`;
export const USER_FLAG_CODE = 'not-relevant';
export const USER_FLAG_DISPLAY = 'Marked incorrect or not relevant by patient';

// The note: a meta.extension with a valueString
export const PATIENT_NOTE_EXTENSION_URL = `${SYSTEM_BASE}/StructureDefinition/patient-note`;
export const PATIENT_NOTE_MAX_LENGTH = 500;

// The server's $summary drops meta, so what the summary needs from it is carried through as
// top-level extensions and moved back afterwards (toSummaryUpload / fromSummaryOutput). To carry
// another tag or meta extension, add its system or URL here.
export const SUMMARY_CARRIED_TAG_SYSTEMS: readonly string[] = [USER_FLAG_SYSTEM];
export const SUMMARY_CARRIED_EXTENSION_URLS: readonly string[] = [PATIENT_NOTE_EXTENSION_URL];
// A carried tag travels as { url: META_TAG_CARRIER_URL, valueCoding: <the tag> }. Carried meta
// extensions keep their own URL.
export const META_TAG_CARRIER_URL = `${SYSTEM_BASE}/StructureDefinition/meta-tag`;
