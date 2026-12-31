import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import type { Resource } from 'fhir/r4';
import { ResourceHelper } from '$lib/utils/ResourceHelper';
import {
  annotationsVersion,
  applyAnnotationsInPlace,
  canFlag,
  copyAnnotations,
  fromSummaryOutput,
  getAnnotations,
  getPatientNote,
  isFlagged,
  normalizeNote,
  toSummaryUpload,
  withAnnotations
} from '$lib/utils/resourceAnnotations';
import {
  META_TAG_CARRIER_URL,
  PATIENT_NOTE_EXTENSION_URL,
  PATIENT_NOTE_MAX_LENGTH,
  USER_FLAG_CODE,
  USER_FLAG_SYSTEM
} from '$lib/config/annotations';

const OTHER_TAG = { system: 'http://example.com/other-tag', code: 'keep' };
const OTHER_META_EXTENSION = { url: 'http://example.com/other-meta-extension', valueString: 'keep' };
const OTHER_EXTENSION = { url: 'http://example.com/other-extension', valueBoolean: true };

function condition(overrides: Record<string, unknown> = {}): Resource {
  return {
    resourceType: 'Condition',
    id: 'c1',
    code: { text: 'Asthma' },
    subject: { reference: 'Patient/p1' },
    ...overrides
  } as Resource;
}

const flagTags = (resource: Resource) =>
  (resource.meta?.tag ?? []).filter((tag) => tag.system === USER_FLAG_SYSTEM && tag.code === USER_FLAG_CODE);
const noteExtensions = (resource: Resource) =>
  (resource.meta?.extension ?? []).filter((extension) => extension.url === PATIENT_NOTE_EXTENSION_URL);

describe('withAnnotations', () => {
  it('adds a flag tag and a note extension to meta, readable back with getAnnotations', () => {
    const annotated = withAnnotations(condition(), { flagged: true, note: 'Resolved in 2021' });

    expect(flagTags(annotated)).toHaveLength(1);
    expect(noteExtensions(annotated)).toEqual([{ url: PATIENT_NOTE_EXTENSION_URL, valueString: 'Resolved in 2021' }]);
    expect(isFlagged(annotated)).toBe(true);
    expect(getPatientNote(annotated)).toBe('Resolved in 2021');
    expect(getAnnotations(annotated)).toEqual({ flagged: true, note: 'Resolved in 2021' });
  });

  it('does not change the resource it is given', () => {
    const original = condition({ meta: { tag: [OTHER_TAG] } });
    const before = structuredClone(original);

    withAnnotations(original, { flagged: true, note: 'note' });

    expect(original).toEqual(before);
  });

  it('keeps other meta content when adding and removing annotations', () => {
    const original = condition({ meta: { versionId: '3', tag: [OTHER_TAG], extension: [OTHER_META_EXTENSION] } });

    const annotated = withAnnotations(original, { flagged: true, note: 'note' });
    expect(annotated.meta?.versionId).toBe('3');
    expect(annotated.meta?.tag).toContainEqual(OTHER_TAG);
    expect(annotated.meta?.extension).toContainEqual(OTHER_META_EXTENSION);

    const cleared = withAnnotations(annotated, { flagged: false, note: '' });
    expect(cleared.meta).toEqual({ versionId: '3', tag: [OTHER_TAG], extension: [OTHER_META_EXTENSION] });
  });

  it('replaces an existing note and never duplicates the flag', () => {
    const once = withAnnotations(condition(), { flagged: true, note: 'first' });
    const twice = withAnnotations(once, { flagged: true, note: 'second' });

    expect(flagTags(twice)).toHaveLength(1);
    expect(noteExtensions(twice)).toEqual([{ url: PATIENT_NOTE_EXTENSION_URL, valueString: 'second' }]);
  });

  it('removes meta altogether when nothing else is left in it', () => {
    const annotated = withAnnotations(condition(), { flagged: true, note: 'note' });

    const cleared = withAnnotations(annotated, { flagged: false, note: '' });

    expect(cleared).not.toHaveProperty('meta');
  });

  it('trims the note, stores a blank one as no note, and cuts it to the maximum length', () => {
    expect(getPatientNote(withAnnotations(condition(), { flagged: false, note: '  spaced  ' }))).toBe('spaced');
    expect(withAnnotations(condition(), { flagged: false, note: '   ' })).not.toHaveProperty('meta');

    const long = 'x'.repeat(PATIENT_NOTE_MAX_LENGTH + 20);
    expect(getPatientNote(withAnnotations(condition(), { flagged: false, note: long }))).toHaveLength(PATIENT_NOTE_MAX_LENGTH);
    expect(normalizeNote(long)).toHaveLength(PATIENT_NOTE_MAX_LENGTH);
  });

  it('never flags a Patient, but lets it have a note', () => {
    const patient = { resourceType: 'Patient', id: 'p1' } as Resource;

    const annotated = withAnnotations(patient, { flagged: true, note: 'Goes by a middle name' });

    expect(canFlag(patient)).toBe(false);
    expect(isFlagged(annotated)).toBe(false);
    expect(getPatientNote(annotated)).toBe('Goes by a middle name');
  });

  it('leaves the resource identity (tempId) and content (core) unchanged', () => {
    const original = condition();
    const annotated = withAnnotations(original, { flagged: true, note: 'note' });

    expect(new ResourceHelper(annotated).tempId).toBe(new ResourceHelper(original).tempId);
    expect(ResourceHelper.hasSameCore(annotated, original)).toBe(true);
  });
});

describe('getAnnotations', () => {
  it('reports no flag and an empty note for a resource without annotations', () => {
    expect(getAnnotations(condition())).toEqual({ flagged: false, note: '' });
    expect(getAnnotations(undefined)).toEqual({ flagged: false, note: '' });
  });

  it('ignores other tags and extensions', () => {
    const resource = condition({ meta: { tag: [OTHER_TAG], extension: [OTHER_META_EXTENSION] } });

    expect(getAnnotations(resource)).toEqual({ flagged: false, note: '' });
  });
});

describe('ResourceHelper include default', () => {
  it('starts a flagged resource out excluded and an unflagged one included', () => {
    const flagged = withAnnotations(condition(), { flagged: true, note: '' });
    const noted = withAnnotations(condition(), { flagged: false, note: 'note' });

    expect(new ResourceHelper(flagged).include).toBe(false);
    expect(new ResourceHelper(noted).include).toBe(true);
    expect(new ResourceHelper(condition()).include).toBe(true);
  });

  it('keeps an include passed in explicitly, as when restoring a serialized helper', () => {
    const flagged = withAnnotations(condition(), { flagged: true, note: '' });

    expect(new ResourceHelper(flagged, false, true).include).toBe(true);
    expect(ResourceHelper.fromJSON(new ResourceHelper(flagged, false, true).toJSON()).include).toBe(true);
  });
});

describe('copyAnnotations', () => {
  it('gives the target the source flag and note, in place', () => {
    const from = withAnnotations(condition(), { flagged: true, note: 'from the old copy' });
    const to = condition({ id: 'c2', meta: { tag: [OTHER_TAG] } });

    copyAnnotations(from, to);

    expect(getAnnotations(to)).toEqual({ flagged: true, note: 'from the old copy' });
    expect(to.meta?.tag).toContainEqual(OTHER_TAG);
  });

  it("keeps the target's own note and flag", () => {
    const from = withAnnotations(condition(), { flagged: false, note: 'old note' });
    const to = withAnnotations(condition({ id: 'c2' }), { flagged: true, note: 'new note' });

    copyAnnotations(from, to);

    expect(getAnnotations(to)).toEqual({ flagged: true, note: 'new note' });
  });

  it('leaves the target untouched when the source has no annotations', () => {
    const to = condition({ id: 'c2' });

    copyAnnotations(condition(), to);

    expect(to).not.toHaveProperty('meta');
  });
});

describe('applyAnnotationsInPlace', () => {
  it('sets meta on the helper resources, keeping the same helper, and bumps annotationsVersion', () => {
    const rh = new ResourceHelper(condition());
    const tempId = rh.tempId;
    const saved = withAnnotations(condition(), { flagged: false, note: 'saved note' });
    const versionBefore = get(annotationsVersion);

    applyAnnotationsInPlace(rh, saved.meta);

    expect(getPatientNote(rh.resource)).toBe('saved note');
    expect(getPatientNote(rh.original_resource)).toBe('saved note');
    expect(rh.tempId).toBe(tempId);
    expect(get(annotationsVersion)).toBe(versionBefore + 1);
  });

  it('excludes a resource when it becomes flagged and includes it when unflagged', () => {
    const rh = new ResourceHelper(condition());

    applyAnnotationsInPlace(rh, withAnnotations(condition(), { flagged: true, note: '' }).meta);
    expect(rh.include).toBe(false);

    applyAnnotationsInPlace(rh, undefined);
    expect(rh.include).toBe(true);
    expect(rh.resource).not.toHaveProperty('meta');
  });

  it("leaves include alone when the flag doesn't change", () => {
    const rh = new ResourceHelper(condition());
    rh.include = false; // e.g. unchecked by hand in the summary builder

    applyAnnotationsInPlace(rh, withAnnotations(condition(), { flagged: false, note: 'note' }).meta);

    expect(rh.include).toBe(false);
  });

  it('does not share the meta object between the helper resources', () => {
    const rh = new ResourceHelper(condition());
    const meta = withAnnotations(condition(), { flagged: false, note: 'note' }).meta;

    applyAnnotationsInPlace(rh, meta);

    expect(rh.resource.meta).not.toBe(rh.original_resource.meta);
    expect(rh.resource.meta).not.toBe(meta);
  });
});

describe('toSummaryUpload / fromSummaryOutput', () => {
  it('carries the flag and note as top-level extensions without changing the original', () => {
    const original = withAnnotations(condition(), { flagged: true, note: 'for my doctor' });
    const before = structuredClone(original);

    const upload = toSummaryUpload(original) as any;

    expect(original).toEqual(before);
    expect(upload.extension).toContainEqual({ url: PATIENT_NOTE_EXTENSION_URL, valueString: 'for my doctor' });
    expect(upload.extension).toContainEqual({
      url: META_TAG_CARRIER_URL,
      valueCoding: expect.objectContaining({ system: USER_FLAG_SYSTEM, code: USER_FLAG_CODE })
    });
  });

  it('adds to a resource\'s own extensions and carries only the registered meta', () => {
    const original = withAnnotations(
      condition({ extension: [OTHER_EXTENSION], meta: { tag: [OTHER_TAG], extension: [OTHER_META_EXTENSION] } }),
      { flagged: true, note: 'note' }
    );

    const upload = toSummaryUpload(original) as any;

    expect(upload.extension[0]).toEqual(OTHER_EXTENSION);
    expect(upload.extension).toHaveLength(3);
    expect(upload.extension).not.toContainEqual(expect.objectContaining({ valueCoding: OTHER_TAG }));
    expect(upload.extension).not.toContainEqual(OTHER_META_EXTENSION);
  });

  it('adds nothing to a resource without annotations', () => {
    expect(toSummaryUpload(condition())).not.toHaveProperty('extension');
  });

  it('moves the carried values back into meta once $summary has dropped meta', () => {
    const upload = toSummaryUpload(withAnnotations(
      condition({ extension: [OTHER_EXTENSION] }),
      { flagged: true, note: 'for my doctor' }
    )) as any;
    // What $summary returns: the resource without its meta
    const output = { ...upload };
    delete output.meta;

    const restored = fromSummaryOutput(output) as any;

    expect(restored).toBe(output);
    expect(getAnnotations(restored)).toEqual({ flagged: true, note: 'for my doctor' });
    expect(restored.extension).toEqual([OTHER_EXTENSION]);
  });

  it('removes extension altogether when only carried values were in it', () => {
    const output = toSummaryUpload(withAnnotations(condition(), { flagged: true, note: 'note' })) as any;
    delete output.meta;

    expect(fromSummaryOutput(output)).not.toHaveProperty('extension');
  });

  it('does not duplicate values meta still has, if the server kept it', () => {
    const output = toSummaryUpload(withAnnotations(condition(), { flagged: true, note: 'note' }));

    const restored = fromSummaryOutput(output);

    expect(flagTags(restored)).toHaveLength(1);
    expect(noteExtensions(restored)).toHaveLength(1);
  });

  it('leaves a resource without carried extensions as it is', () => {
    const resource = condition({ extension: [OTHER_EXTENSION] });
    const before = structuredClone(resource);

    expect(fromSummaryOutput(resource)).toEqual(before);
  });
});
