/***
A patient's own annotations on a resource: a flag saying it is incorrect or not relevant, and a
note for their care team. Both are kept in the resource's meta (a tag and an extension), which
ResourceHelper leaves out of a resource's identity (tempId) and content (core), so annotating
a resource never makes it look like a different or changed one.

A flagged resource starts out excluded (ResourceHelper.include), which leaves it out of the
health chat and unselected in a new summary.

  const { flagged, note } = getAnnotations(resource);
  const updated = withAnnotations(resource, { flagged: true, note: 'Resolved in 2021' });
***/

import type { Coding, Extension, Meta, Resource } from 'fhir/r4';
import { writable } from 'svelte/store';
import {
  META_TAG_CARRIER_URL,
  PATIENT_NOTE_EXTENSION_URL,
  PATIENT_NOTE_MAX_LENGTH,
  SUMMARY_CARRIED_EXTENSION_URLS,
  SUMMARY_CARRIED_TAG_SYSTEMS,
  USER_FLAG_CODE,
  USER_FLAG_DISPLAY,
  USER_FLAG_SYSTEM
} from '$lib/config/annotations';
// Type only: ResourceHelper imports this module
import type { ResourceHelper } from '$lib/utils/ResourceHelper';

export interface ResourceAnnotations {
  flagged: boolean;
  note: string; // empty when there is no note
}

/**
 * Bumped whenever annotations are changed in place on resources already on screen. Saving changes
 * only the one resource's meta rather than its collection, so nothing would redraw otherwise:
 * components that show annotations read this to know when to look again.
 */
export const annotationsVersion = writable(0);

const isFlagTag = (tag: Coding) => tag.system === USER_FLAG_SYSTEM && tag.code === USER_FLAG_CODE;
const isNoteExtension = (extension: Extension) => extension.url === PATIENT_NOTE_EXTENSION_URL;

export function isFlagged(resource: Resource | undefined): boolean {
  return !!resource?.meta?.tag?.some(isFlagTag);
}

export function getPatientNote(resource: Resource | undefined): string | undefined {
  return resource?.meta?.extension?.find(isNoteExtension)?.valueString?.trim() || undefined;
}

export function getAnnotations(resource: Resource | undefined): ResourceAnnotations {
  return { flagged: isFlagged(resource), note: getPatientNote(resource) ?? '' };
}

// A Patient isn't flagged: which Patient a dataset or summary uses is chosen separately
export function canFlag(resource: Resource | undefined): boolean {
  return !!resource && resource.resourceType !== 'Patient';
}

// A note as it is stored: trimmed and at most PATIENT_NOTE_MAX_LENGTH characters
export function normalizeNote(note: string | undefined): string {
  return (note ?? '').trim().slice(0, PATIENT_NOTE_MAX_LENGTH);
}

/**
 * meta with the flag and note set as given and everything else in it kept, or undefined if
 * nothing would be left in it. Doesn't change the meta it is given.
 */
function annotatedMeta(meta: Meta | undefined, annotations: ResourceAnnotations): Meta | undefined {
  const next: Meta = { ...meta };
  const tags = (meta?.tag ?? []).filter((tag) => !isFlagTag(tag));
  if (annotations.flagged) {
    tags.push({ system: USER_FLAG_SYSTEM, code: USER_FLAG_CODE, display: USER_FLAG_DISPLAY });
  }
  const extensions = (meta?.extension ?? []).filter((extension) => !isNoteExtension(extension));
  const note = normalizeNote(annotations.note);
  if (note) {
    extensions.push({ url: PATIENT_NOTE_EXTENSION_URL, valueString: note });
  }
  if (tags.length > 0) next.tag = tags; else delete next.tag;
  if (extensions.length > 0) next.extension = extensions; else delete next.extension;
  return Object.keys(next).length > 0 ? next : undefined;
}

function setMeta(resource: Resource, meta: Meta | undefined) {
  if (meta) resource.meta = meta; else delete resource.meta;
}

/**
 * A copy of the resource with its flag and note set as given. A Patient is never flagged (see
 * canFlag). Other meta (tags, extensions, versionId, ...) is kept.
 */
export function withAnnotations<T extends Resource>(resource: T, annotations: ResourceAnnotations): T {
  const copy = structuredClone(resource);
  setMeta(copy, annotatedMeta(copy.meta, { ...annotations, flagged: annotations.flagged && canFlag(copy) }));
  return copy;
}

/**
 * Gives `to` the flag and note of `from`, for a resource that replaces another (e.g. the same
 * resource from a re-import). What `to` already has is kept: it stays flagged if it was, and keeps
 * its own note if it has one. Changes `to` in place.
 */
export function copyAnnotations(from: Resource, to: Resource): void {
  const source = getAnnotations(from);
  if (!source.flagged && !source.note) return;
  const target = getAnnotations(to);
  setMeta(to, annotatedMeta(to.meta, {
    flagged: (source.flagged || target.flagged) && canFlag(to),
    note: target.note || source.note
  }));
}

/**
 * Puts saved meta on a resource already in use (e.g. on screen), rather than replacing its
 * helper: every view holding the helper sees the change without anything being regrouped. If the
 * flag changed, the resource is excluded (flagged) or included (unflagged) to match. Bumps
 * annotationsVersion so annotation displays update.
 */
export function applyAnnotationsInPlace(rh: ResourceHelper, meta: Meta | undefined): void {
  const wasFlagged = isFlagged(rh.resource);
  setMeta(rh.original_resource, meta ? structuredClone(meta) : undefined);
  setMeta(rh.resource, meta ? structuredClone(meta) : undefined);
  const flagged = isFlagged(rh.resource);
  if (flagged !== wasFlagged) {
    rh.include = !flagged;
  }
  annotationsVersion.update((version) => version + 1);
}

/**
 * A copy of the resource to upload for a summary, with the meta the summary needs (see
 * SUMMARY_CARRIED_TAG_SYSTEMS / SUMMARY_CARRIED_EXTENSION_URLS) also added as top-level
 * extensions, since the server's $summary drops meta. fromSummaryOutput moves them back.
 */
export function toSummaryUpload<T extends Resource>(resource: T): T {
  const copy = structuredClone(resource) as T & { extension?: Extension[] };
  const carried: Extension[] = [
    ...(copy.meta?.tag ?? [])
      .filter((tag) => !!tag.system && SUMMARY_CARRIED_TAG_SYSTEMS.includes(tag.system))
      .map((tag) => ({ url: META_TAG_CARRIER_URL, valueCoding: structuredClone(tag) })),
    ...(copy.meta?.extension ?? [])
      .filter((extension) => SUMMARY_CARRIED_EXTENSION_URLS.includes(extension.url))
      .map((extension) => structuredClone(extension))
  ];
  if (carried.length > 0) {
    copy.extension = [...(copy.extension ?? []), ...carried];
  }
  return copy;
}

/**
 * Moves the extensions toSummaryUpload added back into meta, on a resource from the server's
 * $summary output. Carried values replace any copy of them meta still has. Changes the resource
 * in place and returns it.
 */
export function fromSummaryOutput<T extends Resource>(resource: T): T {
  const r = resource as T & { extension?: Extension[] };
  if (!Array.isArray(r.extension)) return resource;
  const tags: Coding[] = [];
  const extensions: Extension[] = [];
  const rest: Extension[] = [];
  for (const extension of r.extension) {
    if (extension.url === META_TAG_CARRIER_URL && extension.valueCoding) {
      tags.push(extension.valueCoding);
    } else if (SUMMARY_CARRIED_EXTENSION_URLS.includes(extension.url)) {
      extensions.push(extension);
    } else {
      rest.push(extension);
    }
  }
  if (tags.length === 0 && extensions.length === 0) return resource;

  if (rest.length > 0) r.extension = rest; else delete r.extension;
  const sameTag = (a: Coding, b: Coding) => a.system === b.system && a.code === b.code;
  const meta: Meta = { ...r.meta };
  const keptTags = (meta.tag ?? []).filter((tag) => !tags.some((carried) => sameTag(tag, carried)));
  const keptExtensions = (meta.extension ?? []).filter((extension) => !extensions.some((carried) => carried.url === extension.url));
  meta.tag = [...keptTags, ...tags];
  meta.extension = [...keptExtensions, ...extensions];
  if (meta.tag.length === 0) delete meta.tag;
  if (meta.extension.length === 0) delete meta.extension;
  r.meta = meta;
  return resource;
}
