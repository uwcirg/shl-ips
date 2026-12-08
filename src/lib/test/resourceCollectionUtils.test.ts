import { describe, expect, it } from 'vitest';
import { CATEGORIES, METHODS } from '$lib/config/tags';
import {
  PATIENT_AUTHORED_LABEL,
  getDatasetKey,
  getFriendlySourceNameBySource,
  getFriendlySourceNames,
  getSourceLabels
} from '$lib/utils/resourceCollectionUtils';

type Info = { sourceName: string; category: string; method: string; source: string };

function dataset(overrides: Partial<Info> = {}): Info {
  return {
    category: CATEGORIES.PROVIDER_HEALTH_RECORD,
    method: METHODS.PROVIDER_HEALTH_RECORD_SOF,
    source: 'https://fhir.kp.org/r4',
    sourceName: 'Kaiser Permanente',
    ...overrides
  };
}

const story = dataset({
  category: CATEGORIES.PATIENT_STORY,
  method: METHODS.PATIENT_STORY_FORM,
  source: 'patient-story-form',
  sourceName: 'My Story'
});
const polst = dataset({
  category: CATEGORIES.ADVANCE_DIRECTIVES,
  method: METHODS.ADVANCE_DIRECTIVES_CREATE_POLST,
  source: 'polst-form',
  sourceName: 'My POLST'
});

function labelsOf(...datasets: Info[]): string[] {
  const labels = getSourceLabels(datasets);
  return datasets.map((d) => labels.get(getDatasetKey(d))!);
}

describe('getDatasetKey', () => {
  it('combines category, method and source', () => {
    expect(getDatasetKey(dataset())).toBe(
      'provider-health-record|provider-health-record-sof|https://fhir.kp.org/r4'
    );
  });
});

describe('getSourceLabels', () => {
  it('shows a source with a unique name under that name', () => {
    const bayside = dataset({ source: 'https://bayside.example', sourceName: 'Bayside Clinic' });
    expect(labelsOf(dataset(), bayside)).toEqual(['Kaiser Permanente', 'Bayside Clinic']);
  });

  it("shows all of the user's own data under one name", () => {
    expect(labelsOf(story, polst)).toEqual([PATIENT_AUTHORED_LABEL, PATIENT_AUTHORED_LABEL]);
  });

  it('says how each was imported when two sources share a name', () => {
    const file = dataset({ method: METHODS.PROVIDER_HEALTH_RECORD_FILE, source: 'kp-export.json' });
    expect(labelsOf(dataset(), file)).toEqual([
      'Kaiser Permanente (Sandbox EHR)',
      'Kaiser Permanente (File Upload)'
    ]);
  });

  it('adds where each came from when they were imported the same way', () => {
    const second = dataset({ source: 'https://fhir.kp-nw.org/api' });
    expect(labelsOf(dataset(), second)).toEqual([
      'Kaiser Permanente (Sandbox EHR, fhir.kp.org)',
      'Kaiser Permanente (Sandbox EHR, fhir.kp-nw.org)'
    ]);
  });

  it('adds the full address when they are on the same host', () => {
    const second = dataset({ source: 'https://fhir.kp.org/other' });
    expect(labelsOf(dataset(), second)).toEqual([
      'Kaiser Permanente (Sandbox EHR, https://fhir.kp.org/r4)',
      'Kaiser Permanente (Sandbox EHR, https://fhir.kp.org/other)'
    ]);
  });

  it('only adds detail to the sources that need it', () => {
    const file = dataset({ method: METHODS.PROVIDER_HEALTH_RECORD_FILE, source: 'kp-export.json' });
    const bayside = dataset({ source: 'https://bayside.example', sourceName: 'Bayside Clinic' });
    expect(labelsOf(dataset(), file, bayside)).toEqual([
      'Kaiser Permanente (Sandbox EHR)',
      'Kaiser Permanente (File Upload)',
      'Bayside Clinic'
    ]);
  });

  it('does not count patient-authored data as sharing a name with a provider', () => {
    const sameNameStory = { ...story, sourceName: 'Kaiser Permanente' };
    expect(labelsOf(dataset(), sameNameStory)).toEqual(['Kaiser Permanente', PATIENT_AUTHORED_LABEL]);
  });

  it("falls back to the category's name for a method without one", () => {
    const unknown = dataset({ method: 'some-new-method', source: 'elsewhere' });
    expect(labelsOf(dataset(), unknown)).toEqual([
      'Kaiser Permanente (Sandbox EHR)',
      'Kaiser Permanente (Provider Health Records)'
    ]);
  });

  it('falls back to the method when neither it nor its category has a name', () => {
    const unknown = dataset({ category: 'some-new-category', method: 'some-new-method', source: 'elsewhere' });
    expect(labelsOf(dataset(), unknown)).toEqual([
      'Kaiser Permanente (Sandbox EHR)',
      'Kaiser Permanente (some-new-method)'
    ]);
  });
});

describe('getFriendlySourceNames', () => {
  it('lists the names once each: own data first, then providers, then other imports', () => {
    const file = dataset({ method: METHODS.PROVIDER_HEALTH_RECORD_FILE, source: 'kp-export.json' });
    const aetna = dataset({
      method: METHODS.PROVIDER_HEALTH_RECORD_CARINBB,
      source: 'https://aetna.example',
      sourceName: 'Aetna'
    });
    expect(getFriendlySourceNames([file, dataset(), story, aetna, polst])).toEqual([
      PATIENT_AUTHORED_LABEL,
      'Aetna',
      'Kaiser Permanente (Sandbox EHR)',
      'Kaiser Permanente (File Upload)'
    ]);
  });

  it("lets a patient-authored dataset's own name be looked up as the name it's shown under", () => {
    getFriendlySourceNames([story]);
    expect(getFriendlySourceNameBySource('My Story')).toBe(PATIENT_AUTHORED_LABEL);
  });

  it('looks up a name it is shown under as itself', () => {
    expect(getFriendlySourceNameBySource('Kaiser Permanente (File Upload)')).toBe(
      'Kaiser Permanente (File Upload)'
    );
  });
});
