import { describe, expect, it } from 'vitest';
import type { Resource } from 'fhir/r4';
import { describeResource, describeResourceDetails } from '$lib/utils/fhirDisplay';

const SNOMED = 'http://snomed.info/sct';
const concept = (text: string, code = '123') => ({ coding: [{ system: SNOMED, code, display: text }] });

describe('describeResource', () => {
  const allergy = {
    resourceType: 'AllergyIntolerance',
    id: 'a1',
    meta: { versionId: '1' },
    identifier: [{ system: 'urn:test', value: 'x', type: concept('Medical record number') }],
    clinicalStatus: { coding: [{ code: 'inactive' }] },
    code: concept('Peanut'),
    category: [{ coding: [{ system: 'urn:test', code: 'food' }] }],
    reaction: [
      { manifestation: [concept('Hives')], severity: 'mild' },
      { manifestation: [concept('Swelling'), concept('Hives')] }
    ],
    criticality: 'low',
    onsetDateTime: '2019-04-02',
    recordedDate: '2020-01-01T10:00:00Z'
  } as unknown as Resource;

  it('heads a resource with the concept it is about, and lists its other concepts, values and dates', () => {
    const description = describeResource(allergy);

    expect(description.title).toBeUndefined();
    expect(description.headlineConcepts).toEqual([concept('Peanut')]);
    expect(description.additionalStatuses).toEqual(['inactive']);
    // A concept with only a system and code says nothing, so category has no line; manifestations
    // from every reaction share one
    expect(description.conceptFields).toEqual([
      { key: 'reaction.manifestation', label: 'Manifestation', text: 'Hives, Swelling' }
    ]);
    expect(description.otherFields).toEqual([{ key: 'criticality', label: 'Criticality', value: 'low' }]);
    expect(description.dateFields).toEqual([
      { key: 'onsetDateTime', label: 'Onset', period: false },
      { key: 'recordedDate', label: 'Recorded Date', period: false }
    ]);
  });

  it('heads a resource with its name, then a title or description, then its type', () => {
    expect(describeResource({ resourceType: 'Practitioner', name: [{ given: ['Ada'], family: 'Lovelace' }], code: concept('X') } as any).title)
      .toBe('Ada Lovelace');
    expect(describeResource({ resourceType: 'CarePlan', title: 'Diabetes plan', category: [concept('Assessment')] } as any))
      .toMatchObject({ title: 'Diabetes plan', headlineConcepts: [] });
    expect(describeResource({ resourceType: 'Encounter', type: [concept('Checkup')] } as any).headlineConcepts)
      .toEqual([concept('Checkup')]);
  });

  it('limits the plain values to maxOtherFields', () => {
    const resource = { resourceType: 'Basic', a: '1', b: '2', c: '3', d: '4', e: '5', f: '6', g: '7' } as any;
    expect(describeResource(resource, { maxOtherFields: 6 }).otherFields.map(({ key }) => key)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(describeResource(resource).otherFields).toHaveLength(7);
  });
});

describe('describeResourceDetails', () => {
  const practitioner = { resourceType: 'Practitioner', id: 'pr1', name: [{ given: ['Ada'], family: 'Lovelace' }] } as Resource;
  const resolve = (reference: string) => (reference === 'Practitioner/pr1' ? practitioner : undefined);

  const request = {
    resourceType: 'MedicationRequest',
    id: 'mr1',
    meta: { versionId: '3', tag: [{ system: 'urn:tag', code: 'secret-tag' }] },
    text: { status: 'generated', div: '<div>narrative</div>' },
    extension: [{ url: 'http://example.org/ext', valueString: 'extension value' }],
    identifier: [{ system: 'urn:ids', value: 'identifier-value' }],
    status: 'entered-in-error',
    intent: 'order',
    medicationCodeableConcept: concept('Metformin 500 mg tablet', '860975'),
    subject: { reference: 'Patient/p1', display: 'Jane Doe' },
    requester: { reference: 'Practitioner/pr1' },
    recorder: { reference: 'Practitioner/unknown' },
    performer: { display: 'Main Street Pharmacy' },
    authoredOn: '2023-05-01',
    doNotPerform: false,
    instantiatesUri: ['http://example.org/protocol'],
    dosageInstruction: [{ text: 'Take one tablet twice a day', route: concept('Oral') }],
    note: [{ text: 'Take with food' }],
    dispenseRequest: {
      quantity: { value: 60, unit: 'tablets', system: 'http://unitsofmeasure.org', code: '{tbl}' },
      expectedSupplyDuration: { value: 30, unit: 'days', code: 'd' }
    }
  } as unknown as Resource;

  it('lists every readable field in words, in the resource\'s own order', () => {
    const { fields, dateFields } = describeResourceDetails(request, resolve);

    expect(fields.map(({ label, text }) => `${label}: ${text}`)).toEqual([
      'Status: Entered in error',
      'Intent: order',
      'Medication: Metformin 500 mg tablet',
      'Requester: Ada Lovelace',
      'Performer: Main Street Pharmacy',
      'Do Not Perform: No',
      'Dosage Instruction: Take one tablet twice a day',
      'Note: Take with food'
    ]);
    expect(dateFields).toEqual([{ key: 'authoredOn', label: 'Authored On', period: false }]);
  });

  it('never shows systems, codes, identifiers, web addresses, extensions, meta, narrative, ids or the patient', () => {
    const shown = JSON.stringify(describeResourceDetails(request, resolve));

    for (const hidden of [SNOMED, '860975', 'urn:', 'identifier-value', 'http', 'extension value', 'secret-tag', 'narrative', 'mr1', 'Jane Doe', 'Patient']) {
      expect(shown).not.toContain(hidden);
    }
  });

  it('shows quantities, ranges, ratios and money with their units', () => {
    const { fields } = describeResourceDetails({
      resourceType: 'Observation',
      valueQuantity: { value: 7.2, unit: 'mmol/L', system: 'http://unitsofmeasure.org', code: 'mmol/L' },
      referenceRange: [{ low: { value: 4, unit: 'mmol/L' }, high: { value: 6, unit: 'mmol/L' } }],
      valueRatio: { numerator: { value: 1, unit: 'mg' }, denominator: { value: 2, unit: 'mL' } },
      cost: { value: 12.5, currency: 'USD' },
      quantity: { value: 3 },
      ageRange: { high: { value: 65, unit: 'years' } }
    } as any);

    expect(fields.map(({ label, text }) => `${label}: ${text}`)).toEqual([
      'Value: 7.2 mmol/L',
      'Reference Range: 4 mmol/L to 6 mmol/L',
      'Value: 1 mg per 2 mL',
      'Cost: $12.50',
      'Quantity: 3',
      'Age: At most 65 years'
    ]);
  });

  it('names references from the resources at hand, and leaves out what it cannot name', () => {
    const medication = { resourceType: 'Medication', id: 'm1', code: concept('Lisinopril 10 mg tablet') } as Resource;
    const { fields } = describeResourceDetails({
      resourceType: 'MedicationStatement',
      medicationReference: { reference: 'Medication/m1' },
      subject: { reference: 'Patient/p1' },
      informationSource: { reference: 'RelatedPerson/r1' },
      derivedFrom: [
        { reference: 'Practitioner/pr1' },
        { reference: 'Organization/o1' },
        { reference: 'Organization/o2', display: 'Clinic' }
      ]
    } as any, (reference) => (reference === 'Medication/m1' ? medication : resolve(reference)));

    expect(fields.map(({ label, text }) => `${label}: ${text}`)).toEqual([
      'Medication: Lisinopril 10 mg tablet',
      'Derived From: Ada Lovelace, Clinic'
    ]);
  });
});
