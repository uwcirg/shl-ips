import { CATEGORIES, METHODS } from "$lib/config/tags";
import { DATA_CATEGORY_NAMES, METHOD_NAMES } from "$lib/config/config";

type CollectionInfo = {sourceName: string, category: string, method: string, source: string};

// The one name all of the user's own data is shown under
export const PATIENT_AUTHORED_LABEL = "Patient Authored Data";

// Get collections that come from provider servers
export function isProviderCollection(collection: CollectionInfo) {
  return (
    collection.method === METHODS.PROVIDER_HEALTH_RECORD_SOF ||
    collection.method === METHODS.PROVIDER_HEALTH_RECORD_SOF_SEARCH ||
    collection.method === METHODS.PROVIDER_HEALTH_RECORD_TEFCA ||
    collection.method === METHODS.PROVIDER_HEALTH_RECORD_CARINBB ||
    collection.method === METHODS.ADVANCE_DIRECTIVES_SEARCH
  );
}

// Get collections that the patient wrote
export function isPatientCollection(collection: CollectionInfo) {
  return (
    !isProviderCollection(collection) &&
    collection.category !== CATEGORIES.PROVIDER_HEALTH_RECORD
  );
}

// Get collections that are ambiguous (url, file, etc.)
export function isOtherCollection(collection: CollectionInfo) {
  return (
    !isProviderCollection(collection) &&
    !isPatientCollection(collection)
  );
}

export function sortCollections(a: CollectionInfo, b: CollectionInfo) {
  return a.sourceName.localeCompare(b.sourceName);
}

// Identifies one dataset. FHIRDataService keeps each dataset under its category, method and source,
// so no two datasets share all three.
export function getDatasetKey(collection: CollectionInfo): string {
  return `${collection.category}|${collection.method}|${collection.source}`;
}

// How a dataset was imported, by its method's display name (or its category's, for a method
// without one)
function importedAs(collection: CollectionInfo): string {
  return (
    (METHOD_NAMES as Record<string, { name: string }>)[collection.method]?.name ??
    (DATA_CATEGORY_NAMES as Record<string, { name: string }>)[collection.category]?.name ??
    collection.method
  );
}

function sourceHost(source: string): string {
  try {
    return new URL(source).host || source;
  } catch {
    return source;
  }
}

/**
 * The name each dataset is shown under, by dataset key (see getDatasetKey): in filters, source
 * colours and labels.
 *
 * - The user's own data is all shown under one name, PATIENT_AUTHORED_LABEL.
 * - Other datasets are shown under their source name. When two or more share a name, each gets
 *   how it was imported added (its method's name from METHOD_NAMES), as in
 *   "Kaiser Permanente (Provider EHR)" and "Kaiser Permanente (File Upload)", and if that's the
 *   same too, where it came from: "Kaiser Permanente (Provider EHR, fhir.kp.org)".
 */
export function getSourceLabels(collectionInfo: CollectionInfo[]): Map<string, string> {
  const labels = new Map<string, string>();
  const byName = new Map<string, Map<string, CollectionInfo>>();
  for (const collection of collectionInfo) {
    const key = getDatasetKey(collection);
    if (isPatientCollection(collection)) {
      labels.set(key, PATIENT_AUTHORED_LABEL);
      continue;
    }
    const sameName = byName.get(collection.sourceName) ?? new Map<string, CollectionInfo>();
    sameName.set(key, collection);
    byName.set(collection.sourceName, sameName);
  }

  for (const [name, datasets] of byName) {
    if (datasets.size === 1) {
      const [key] = datasets.keys();
      labels.set(key, name);
      continue;
    }
    const timesUsed = new Map<string, number>();
    for (const collection of datasets.values()) {
      const qualifier = importedAs(collection);
      timesUsed.set(qualifier, (timesUsed.get(qualifier) ?? 0) + 1);
    }
    const proposed = new Map<string, string>();
    for (const [key, collection] of datasets) {
      const qualifier = importedAs(collection);
      proposed.set(
        key,
        (timesUsed.get(qualifier) ?? 0) > 1
          ? `${name} (${qualifier}, ${sourceHost(collection.source)})`
          : `${name} (${qualifier})`
      );
    }
    // Two sources on the same host: fall back to their full addresses
    const labelCounts = new Map<string, number>();
    for (const label of proposed.values()) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
    for (const [key, label] of proposed) {
      const collection = datasets.get(key)!;
      labels.set(
        key,
        (labelCounts.get(label) ?? 0) > 1
          ? `${name} (${importedAs(collection)}, ${collection.source})`
          : label
      );
    }
  }
  return labels;
}

/**
 * The names of the user's sources, once each, in the order they're listed (the user's own data
 * first, then providers, then other imports): see getSourceLabels.
 */
export function getFriendlySourceNames(collectionInfo: Array<CollectionInfo>): Array<string> {
  const labels = getSourceLabels(collectionInfo);
  const labelOf = (collection: CollectionInfo) => labels.get(getDatasetKey(collection)) ?? collection.sourceName;
  const byLabel = (a: CollectionInfo, b: CollectionInfo) => labelOf(a).localeCompare(labelOf(b));

  let patientCollections = collectionInfo.filter(isPatientCollection);
  // Lets a patient-authored dataset's own source name be looked up as the name it's shown under
  patientCollections.forEach((collection) => memoizeFriendlySourceNames(collection.sourceName, PATIENT_AUTHORED_LABEL));
  let providerCollections = collectionInfo.filter(isProviderCollection).sort(byLabel);
  let otherCollections = collectionInfo.filter(isOtherCollection).sort(byLabel);
  let displayCollectionInfo = new Set([
    ...patientCollections,
    ...providerCollections,
    ...otherCollections
  ].map(labelOf));
  return Array.from(displayCollectionInfo);
}

const FRIENDLY_SOURCE_NAMES = new Map();
export function getFriendlySourceName(collectionInfo: CollectionInfo): string {
  if (FRIENDLY_SOURCE_NAMES.has(collectionInfo.sourceName)) {
    return FRIENDLY_SOURCE_NAMES.get(collectionInfo.sourceName);
  }

  let friendly = isPatientCollection(collectionInfo) ? PATIENT_AUTHORED_LABEL : collectionInfo.sourceName;
  memoizeFriendlySourceNames(collectionInfo.sourceName, friendly);
  return friendly;
}

// The name a source is shown under. Given a name from getSourceLabels, that is the name itself; a
// patient-authored dataset's own source name gives PATIENT_AUTHORED_LABEL.
export function getFriendlySourceNameBySource(sourceName: string): string {
  if (FRIENDLY_SOURCE_NAMES.has(sourceName)) {
    return FRIENDLY_SOURCE_NAMES.get(sourceName);
  }
  return sourceName;
}

function memoizeFriendlySourceNames(sourceName: string, friendly: string) {
  FRIENDLY_SOURCE_NAMES.set(sourceName, friendly);
}
