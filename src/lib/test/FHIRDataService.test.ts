import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get, writable } from 'svelte/store';
import { fakeAuth } from '$lib/test/mocks';
import {
  FHIRDataService,
  FHIRServiceError,
  MasterPatientWriteUncertainError
} from '$lib/utils/FHIRDataService';
import { StateManager } from '$lib/utils/StateManager';
import { ResourceCollection } from '$lib/utils/ResourceCollection';
import { annotationsVersion, getPatientNote, isFlagged, withAnnotations } from '$lib/utils/resourceAnnotations';

// vi.mock factories are hoisted above this file's own top-level const declarations, so
// anything they reference (including plain string constants) must come from vi.hoisted()
// rather than a plain const, or the factory sees it in its temporal dead zone
// ("Cannot access 'BASE' before initialization").
const {
  BASE,
  CATEGORY_SYSTEM,
  METHOD_SYSTEM,
  SOURCE_NAME_SYSTEM,
  PLACEHOLDER_SYSTEM,
  uploadBundleEntriesMock,
  getPatientReferenceFromTransactionResponseMock
} = vi.hoisted(() => ({
  BASE: 'https://fhir.example.com',
  CATEGORY_SYSTEM: 'http://test.example.com/category',
  METHOD_SYSTEM: 'http://test.example.com/method',
  SOURCE_NAME_SYSTEM: 'http://test.example.com/source-name',
  PLACEHOLDER_SYSTEM: 'http://test.example.com/placeholder',
  uploadBundleEntriesMock: vi.fn(),
  getPatientReferenceFromTransactionResponseMock: vi.fn()
}));

vi.mock('$lib/config/config', () => ({
  SOURCE_NAMESPACE: 'urn:test:source',
  INTERMEDIATE_FHIR_SERVER_BASE: BASE,
  IDENTIFIER_SYSTEM: 'http://keycloak.example.com',
  CATEGORY_SYSTEM,
  METHOD_SYSTEM,
  SOURCE_NAME_SYSTEM,
  PLACEHOLDER_SYSTEM
}));

vi.mock('$lib/utils/resourceUploader', () => ({
  uploadBundleEntries: uploadBundleEntriesMock,
  getPatientReferenceFromTransactionResponse: getPatientReferenceFromTransactionResponseMock
}));

function jsonResponse(body: unknown, opts: { ok?: boolean; status?: number; statusText?: string } = {}) {
  return {
    ok: opts.ok ?? true,
    status: opts.status ?? 200,
    statusText: opts.statusText ?? 'OK',
    text: vi.fn().mockResolvedValue(JSON.stringify(body)),
    json: vi.fn().mockResolvedValue(body)
  };
}

function taggedPatient(overrides: Record<string, unknown> = {}): any {
  return {
    resourceType: 'Patient',
    id: 'master-1',
    meta: { tag: [] },
    ...overrides
  };
}

function datasetPatient(
  id: string,
  category: string,
  method: string,
  source: string,
  sourceName?: string
): any {
  return {
    resourceType: 'Patient',
    id,
    meta: {
      source,
      lastUpdated: new Date().toISOString(),
      tag: [
        { system: CATEGORY_SYSTEM, code: category },
        { system: METHOD_SYSTEM, code: method },
        ...(sourceName ? [{ system: SOURCE_NAME_SYSTEM, code: sourceName }] : [])
      ]
    }
  };
}

describe('FHIRDataService', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    uploadBundleEntriesMock.mockReset();
    getPatientReferenceFromTransactionResponseMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('initial state', () => {
    it('starts empty with no master patient and no resources', () => {
      const service = new FHIRDataService(fakeAuth());

      expect(get(service.userResources)).toEqual({});
      expect(get(service.masterPatient)).toBeNull();
      expect(get(service.demographics)).toEqual({});
      expect(get(service.patientLinks)).toEqual([]);
      expect(get(service.loading)).toBe(false);
    });
  });

  describe('setMasterPatient', () => {
    it('wraps the patient, updates the store, and syncs demographics', () => {
      const service = new FHIRDataService(fakeAuth());
      const patient = taggedPatient({
        name: [{ given: ['Jane'], family: 'Doe' }],
        birthDate: '1990-01-01'
      });

      const helper = service.setMasterPatient(patient);

      expect(helper.resource).toEqual(patient);
      expect(get(service.masterPatient)).toBe(helper);
      expect(get(service.demographics)).toEqual({ first: 'Jane', last: 'Doe', dob: '1990-01-01' });
    });
  });

  describe('addDatasetToUserResources', () => {
    it('throws when the collection has no selected patient', () => {
      const service = new FHIRDataService(fakeAuth());

      expect(() => service.addDatasetToUserResources(new ResourceCollection())).toThrow(
        FHIRServiceError
      );
    });

    it('throws when the patient has no category tag', () => {
      const service = new FHIRDataService(fakeAuth());
      const collection = new ResourceCollection(taggedPatient({ meta: { tag: [] } }) as any);

      expect(() => service.addDatasetToUserResources(collection)).toThrow(/category/);
    });

    it('throws when the patient has no method tag', () => {
      const service = new FHIRDataService(fakeAuth());
      const patient = taggedPatient({ meta: { tag: [{ system: CATEGORY_SYSTEM, code: 'labs' }] } });
      const collection = new ResourceCollection(patient);

      expect(() => service.addDatasetToUserResources(collection)).toThrow(/method/);
    });

    it('throws when the patient has no source', () => {
      const service = new FHIRDataService(fakeAuth());
      const patient = taggedPatient({
        meta: {
          tag: [
            { system: CATEGORY_SYSTEM, code: 'labs' },
            { system: METHOD_SYSTEM, code: 'upload' }
          ]
        }
      });
      const collection = new ResourceCollection(patient);

      expect(() => service.addDatasetToUserResources(collection)).toThrow(/source/);
    });

    it('files the collection under category/method/source', () => {
      const service = new FHIRDataService(fakeAuth());
      const collection = new ResourceCollection(datasetPatient('ds-1', 'labs', 'upload', 'src-1'));

      const { status, collection: stored } = service.addDatasetToUserResources(collection);

      expect(stored).toBe(collection);
      expect(get(service.userResources).labs.upload['src-1'].collection).toBe(collection);
      expect(get(status)).toEqual({ state: StateManager.State.IDLE });
    });

    it('sets a starting state before the dataset appears', () => {
      const service = new FHIRDataService(fakeAuth());
      const seen: string[] = [];
      const unsubscribe = service.userResources.subscribe((map: any) => {
        const dataset = map.labs?.upload?.['src-1'];
        if (dataset) seen.push(get(dataset.status).state);
      });

      service.addDatasetToUserResources(
        new ResourceCollection(datasetPatient('ds-1', 'labs', 'upload', 'src-1')),
        StateManager.State.LOADING
      );
      unsubscribe();

      expect(seen).toEqual([StateManager.State.LOADING]);
    });
  });

  describe('getAllResourceCollections / removeDatasetFromUserResources', () => {
    it('flattens all filed collections and can remove them again, cleaning up empty branches', () => {
      const service = new FHIRDataService(fakeAuth());
      const collection = new ResourceCollection(datasetPatient('ds-1', 'labs', 'upload', 'src-1'));
      service.addDatasetToUserResources(collection);

      expect(service.getAllResourceCollections()).toEqual([collection]);
      expect(service.datasetExists('labs', 'upload', 'src-1')).toBe(true);

      service.removeDatasetFromUserResources('labs', 'upload', 'src-1');

      expect(service.getAllResourceCollections()).toEqual([]);
      expect(service.datasetExists('labs', 'upload', 'src-1')).toBe(false);
      expect(get(service.userResources)).toEqual({});
    });
  });

  describe('getDatasets', () => {
    it('returns datasets sorted newest-first and scoped to category/method', () => {
      const service = new FHIRDataService(fakeAuth());
      const older = new ResourceCollection(datasetPatient('ds-old', 'labs', 'upload', 'src-old'));
      (get(older.patient) as any).meta.lastUpdated = '2020-01-01T00:00:00Z';
      const newer = new ResourceCollection(datasetPatient('ds-new', 'labs', 'upload', 'src-new'));
      (get(newer.patient) as any).meta.lastUpdated = '2024-01-01T00:00:00Z';
      const otherMethod = new ResourceCollection(datasetPatient('ds-other', 'labs', 'manual', 'src-manual'));
      (get(otherMethod.patient) as any).meta.lastUpdated = '2022-01-01T00:00:00Z';

      service.addDatasetToUserResources(older);
      service.addDatasetToUserResources(newer);
      service.addDatasetToUserResources(otherMethod);

      const byCategory = service.getDatasets('labs');
      expect(byCategory.map(d => d.collection)).toEqual([newer, otherMethod, older]);

      const byCategoryAndMethod = service.getDatasets('labs', 'upload');
      expect(byCategoryAndMethod).toHaveLength(2);
      expect(byCategoryAndMethod[0].collection).toBe(newer);
      expect(byCategoryAndMethod[1].collection).toBe(older);

      expect(service.getDatasets('imaging')).toEqual([]);
      expect(service.getDatasets('labs', 'nonexistent')).toEqual([]);
    });
  });

  describe('addLinkToMasterPatient', () => {
    it('returns a clone of the master patient with the new link appended, without mutating the original', () => {
      const service = new FHIRDataService(fakeAuth());
      const patient = taggedPatient({ link: [{ other: { reference: 'Patient/existing' }, type: 'seealso' }] });
      service.setMasterPatient(patient);

      const updated = service.addLinkToMasterPatient('Patient/new-dataset');

      expect(updated.link).toEqual([
        { other: { reference: 'Patient/existing' }, type: 'seealso' },
        { other: { reference: 'Patient/new-dataset' }, type: 'seealso' }
      ]);
      expect(get(service.masterPatient).resource.link).toEqual([
        { other: { reference: 'Patient/existing' }, type: 'seealso' }
      ]);
    });
  });

  describe('generateMasterPatientFromAuth', () => {
    it('builds a patient resource from the auth profile', () => {
      const auth = fakeAuth({
        user: writable({
          profile: {
            sub: 'user-42',
            given_name: 'Jane',
            family_name: 'Doe',
            email: 'jane@example.com',
            gender: 'FEMALE',
            birthday: '1990-01-01'
          }
        }) as any
      });
      const service = new FHIRDataService(auth);

      const patient = service.generateMasterPatientFromAuth() as any;

      expect(patient.name[0]).toEqual({ given: ['Jane'], family: 'Doe' });
      expect(patient.birthDate).toBe('1990-01-01');
      expect(patient.gender).toBe('female');
      expect(patient.identifier).toContainEqual({
        system: 'http://keycloak.example.com',
        value: 'user-42'
      });
    });
  });

  describe('fetchAuthUserPatient', () => {
    it('fetches by identifier and sets the master patient when found', async () => {
      const service = new FHIRDataService(fakeAuth());
      const patient = taggedPatient();
      fetchMock.mockResolvedValueOnce(jsonResponse({ total: 1, entry: [{ resource: patient }] }));

      const result = await service.fetchAuthUserPatient();

      expect(fetchMock).toHaveBeenCalledWith(
        `${BASE}/Patient?identifier=http://keycloak.example.com%7Cuser-1`,
        expect.objectContaining({ cache: 'no-cache' })
      );
      expect(result?.resource).toEqual(patient);
      expect(get(service.masterPatient)).toBe(result);
    });

    it('returns undefined and leaves the master patient unset when nothing is found', async () => {
      const service = new FHIRDataService(fakeAuth());
      fetchMock.mockResolvedValueOnce(jsonResponse({ total: 0 }));

      const result = await service.fetchAuthUserPatient();

      expect(result).toBeUndefined();
      expect(get(service.masterPatient)).toBeNull();
    });

    it('wraps a read failure in a FHIRServiceError', async () => {
      const service = new FHIRDataService(fakeAuth());
      fetchMock.mockResolvedValueOnce({
        ok: true,
        text: vi.fn().mockRejectedValue(new Error('connection dropped'))
      });

      await expect(service.fetchAuthUserPatient()).rejects.toBeInstanceOf(FHIRServiceError);
    });
  });

  describe('getOrCreateMasterPatient', () => {
    it('returns the cached master patient without hitting the network', async () => {
      const service = new FHIRDataService(fakeAuth());
      const helper = service.setMasterPatient(taggedPatient());

      const result = await service.getOrCreateMasterPatient();

      expect(result).toBe(helper);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('uses the server-fetched patient when one exists', async () => {
      const service = new FHIRDataService(fakeAuth());
      const patient = taggedPatient();
      fetchMock.mockResolvedValueOnce(jsonResponse({ total: 1, entry: [{ resource: patient }] }));

      const result = await service.getOrCreateMasterPatient();

      expect(result.resource).toEqual(patient);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('creates a new master patient from the auth profile when none exists on the server', async () => {
      const auth = fakeAuth({
        user: writable({
          profile: { sub: 'user-42', given_name: 'Jane', family_name: 'Doe' }
        }) as any
      });
      const service = new FHIRDataService(auth);
      const savedPatient = { resourceType: 'Patient', id: 'new-id', name: [{ given: ['Jane'], family: 'Doe' }] };
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ total: 0 }))
        .mockResolvedValueOnce(jsonResponse(savedPatient));

      const result = await service.getOrCreateMasterPatient();

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][0]).toBe(`${BASE}/Patient`);
      expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'POST' });
      expect(result.resource).toEqual(savedPatient);
    });
  });

  describe('createOrUpdateMasterPatient', () => {
    it('PUTs to the existing patient id when the master patient already has one', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      const savedPatient = taggedPatient({ id: 'master-1', birthDate: '2000-01-01' });
      fetchMock.mockResolvedValueOnce(jsonResponse(savedPatient));

      const result = await service.createOrUpdateMasterPatient({ resourceType: 'Patient', birthDate: '2000-01-01' } as any);

      expect(fetchMock).toHaveBeenCalledWith(
        `${BASE}/Patient/master-1`,
        expect.objectContaining({ method: 'PUT' })
      );
      const sentBody = JSON.parse((fetchMock.mock.calls[0][1] as any).body);
      expect(sentBody.id).toBe('master-1');
      expect(result.resource).toEqual(savedPatient);
    });

    it('throws MasterPatientWriteUncertainError when the request never gets a response', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      const networkError = new Error('offline');
      fetchMock.mockRejectedValueOnce(networkError);

      const error = await service
        .createOrUpdateMasterPatient({ resourceType: 'Patient' } as any)
        .catch(e => e);

      expect(error).toBeInstanceOf(MasterPatientWriteUncertainError);
      expect(error.cause).toBe(networkError);
    });

    it('throws a plain FHIRServiceError when the server rejects the write', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      fetchMock.mockResolvedValueOnce({
        ok: false,
        text: vi.fn().mockResolvedValue('{"issue": "bad request"}')
      });

      const error = await service
        .createOrUpdateMasterPatient({ resourceType: 'Patient' } as any)
        .catch(e => e);

      expect(error).toBeInstanceOf(FHIRServiceError);
      expect(error).not.toBeInstanceOf(MasterPatientWriteUncertainError);
    });

    it('throws MasterPatientWriteUncertainError when the confirmed write cannot be parsed', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      fetchMock.mockResolvedValueOnce({
        ok: true,
        text: vi.fn().mockResolvedValue('not json')
      });

      const error = await service
        .createOrUpdateMasterPatient({ resourceType: 'Patient' } as any)
        .catch(e => e);

      expect(error).toBeInstanceOf(MasterPatientWriteUncertainError);
    });
  });

  describe('fetchDatasetFromPatientReference', () => {
    it('fetches $everything and strips out a duplicate of the master patient', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      const observation = { resourceType: 'Observation', id: 'obs-1' };
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ entry: [{ resource: taggedPatient({ id: 'master-1' }) }, { resource: observation }] })
      );

      const collection = await service.fetchDatasetFromPatientReference('Patient/ds-1');

      expect(fetchMock).toHaveBeenCalledWith(
        `${BASE}/Patient/ds-1/$everything?_count=1000`,
        expect.objectContaining({ cache: 'no-store' })
      );
      expect(collection.getFHIRResources()).toEqual([observation]);
    });

    it('returns an empty collection when the bundle has no entries', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      fetchMock.mockResolvedValueOnce(jsonResponse({}));

      const collection = await service.fetchDatasetFromPatientReference('Patient/ds-1');

      expect(collection.getFHIRResources()).toEqual([]);
    });

    it('follows next links to collect every page of $everything', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      // A collection keeps one copy of resources that differ only by id, so these differ in content
      const obs1 = { resourceType: 'Observation', id: 'obs-1', code: { text: 'obs-1' } };
      const obs2 = { resourceType: 'Observation', id: 'obs-2', code: { text: 'obs-2' } };
      const nextUrl = `${BASE}?_getpages=abc&_getpagesoffset=1000&_count=1000`;
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ entry: [{ resource: obs1 }], link: [{ relation: 'next', url: nextUrl }] }))
        .mockResolvedValueOnce(jsonResponse({ entry: [{ resource: obs2 }] }));

      const collection = await service.fetchDatasetFromPatientReference('Patient/ds-1');

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][0]).toBe(nextUrl);
      expect(fetchMock.mock.calls[1][1]).toEqual(
        expect.objectContaining({ headers: { Authorization: 'Bearer access-token-1' } })
      );
      expect(collection.getFHIRResources()).toEqual([obs1, obs2]);
    });

    it('rejects when a page request fails', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      fetchMock.mockResolvedValueOnce(jsonResponse({ resourceType: 'OperationOutcome' }, { ok: false, status: 500 }));

      await expect(service.fetchDatasetFromPatientReference('Patient/ds-1')).rejects.toThrow(/FHIR request failed/);
    });

    describe('fetching references $everything left out', () => {
      const EVERYTHING = `${BASE}/Patient/ds-1/$everything?_count=1000`;
      // A collection keeps one copy of resources that differ only by id and references, so each
      // request's reference carries a display too
      const request = (id: string, medication: string, extra: Record<string, unknown> = {}) => ({
        resourceType: 'MedicationRequest', id, status: 'active', intent: 'order',
        subject: { reference: 'Patient/ds-1' },
        medicationReference: { reference: `Medication/${medication}`, display: `${id} ${medication}` },
        ...extra
      });
      const medication = (id: string, extra: Record<string, unknown> = {}) =>
        ({ resourceType: 'Medication', id, code: { text: id }, ...extra });

      // Answers each URL from responses; any other request fails the test
      function serve(responses: Record<string, unknown>) {
        fetchMock.mockImplementation(async (url: string) => {
          if (url in responses) return responses[url];
          throw new Error(`unexpected request: ${url}`);
        });
      }
      const ids = (collection: ResourceCollection) => collection.getFHIRResources().map((r: any) => r.id).sort();

      it('searches for missing referenced resources by type and _id', async () => {
        const service = new FHIRDataService(fakeAuth());
        service.setMasterPatient(taggedPatient({ id: 'master-1' }));
        serve({
          [EVERYTHING]: jsonResponse({ entry: [
            { resource: request('mr1', 'm1', { requester: { reference: 'Practitioner/p1' } }) },
            { resource: request('mr2', 'm2') },
            { resource: request('mr3', 'm3') },
            { resource: medication('m3') }
          ] }),
          [`${BASE}/Medication?_id=m1,m2&_count=2`]: jsonResponse({ entry: [{ resource: medication('m1') }, { resource: medication('m2') }] }),
          [`${BASE}/Practitioner?_id=p1&_count=1`]: jsonResponse({ entry: [{ resource: { resourceType: 'Practitioner', id: 'p1', name: [{ family: 'Who' }] } }] })
        });

        const collection = await service.fetchDatasetFromPatientReference('Patient/ds-1');

        // m3 came with $everything, and the Patient reference is never followed
        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(ids(collection)).toEqual(['m1', 'm2', 'm3', 'mr1', 'mr2', 'mr3', 'p1']);
      });

      it('makes no extra requests when nothing is missing', async () => {
        const service = new FHIRDataService(fakeAuth());
        service.setMasterPatient(taggedPatient({ id: 'master-1' }));
        serve({ [EVERYTHING]: jsonResponse({ entry: [{ resource: request('mr1', 'm1') }, { resource: medication('m1') }] }) });

        await service.fetchDatasetFromPatientReference('Patient/ds-1');

        expect(fetchMock).toHaveBeenCalledTimes(1);
      });

      it('fetches what the fetched resources reference, asking for each id only once', async () => {
        const service = new FHIRDataService(fakeAuth());
        service.setMasterPatient(taggedPatient({ id: 'master-1' }));
        serve({
          [EVERYTHING]: jsonResponse({ entry: [{ resource: request('mr1', 'm1') }, { resource: request('mr2', 'gone') }] }),
          // The server no longer has "gone", so it isn't returned, and isn't asked for again
          [`${BASE}/Medication?_id=m1,gone&_count=2`]: jsonResponse({ entry: [
            { resource: medication('m1', { manufacturer: { reference: 'Organization/o1' } }) },
            { resource: { resourceType: 'OperationOutcome', id: 'note' } }
          ] }),
          [`${BASE}/Organization?_id=o1&_count=1`]: jsonResponse({ entry: [{ resource: { resourceType: 'Organization', id: 'o1', name: 'Maker' } }] })
        });

        const collection = await service.fetchDatasetFromPatientReference('Patient/ds-1');

        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(ids(collection)).toEqual(['m1', 'mr1', 'mr2', 'o1']);
      });

      it('keeps the dataset when a search for left-out resources fails', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const service = new FHIRDataService(fakeAuth());
        service.setMasterPatient(taggedPatient({ id: 'master-1' }));
        serve({
          [EVERYTHING]: jsonResponse({ entry: [{ resource: request('mr1', 'm1') }] }),
          [`${BASE}/Medication?_id=m1&_count=1`]: jsonResponse({ resourceType: 'OperationOutcome' }, { ok: false, status: 403 })
        });

        const collection = await service.fetchDatasetFromPatientReference('Patient/ds-1');

        expect(ids(collection)).toEqual(['mr1']);
        expect(console.warn).toHaveBeenCalled();
      });
    });
  });

  describe('syncing a dataset (through loadUserData)', () => {
    const EVERYTHING = `${BASE}/Patient/ds-1/$everything?_count=1000`;
    const PAGE_2 = `${BASE}/page2`;
    const observation = (id: string) => ({ resourceType: 'Observation', id, status: 'final', code: { text: id } });

    // Polls until check passes, so the test can step through a sync that runs in the background
    async function until(check: () => boolean) {
      for (let i = 0; i < 100 && !check(); i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      expect(check()).toBe(true);
    }

    // A service with dataset ds-1 already in place (as the first pass of loading leaves it), whose
    // $everything has two pages; the second waits until the test answers it
    function setUp(existing: any[] = []) {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      const seed = datasetPatient('ds-1', 'labs', 'upload', 'src-1');
      service.addDatasetToUserResources(new ResourceCollection([seed, ...existing]));
      let answerPage2!: (response: unknown) => void;
      const page2 = new Promise((resolve) => { answerPage2 = resolve; });
      fetchMock.mockImplementation(async (url: string) => {
        if (url === EVERYTHING) {
          return jsonResponse({
            entry: [{ resource: seed }, { resource: taggedPatient({ id: 'master-1' }) }, { resource: observation('obs-1') }],
            link: [{ relation: 'next', url: PAGE_2 }]
          });
        }
        if (url === PAGE_2) return page2;
        throw new Error(`unexpected request: ${url}`);
      });
      const dataset = () => get(service.userResources).labs.upload['src-1'];
      const ids = () => dataset().collection.getFHIRResources().map((r: any) => r.id).sort();
      const state = () => get(dataset().status).state;
      return { service, answerPage2, ids, state };
    }

    it('shows each page of a first load as it arrives', async () => {
      const { service, answerPage2, ids, state } = setUp();
      // What a page reading collections through userResources would see last
      let lastSeen: string[] = [];
      service.userResources.subscribe((map: any) => {
        const collection = map.labs?.upload?.['src-1']?.collection;
        if (collection) lastSeen = collection.getFHIRResources().map((r: any) => r.id).sort();
      });

      await service.loadUserData();
      await until(() => ids().includes('obs-1'));

      expect(ids()).toEqual(['ds-1', 'obs-1']); // the master patient is left out
      expect(state()).toBe(StateManager.State.LOADING);

      answerPage2(jsonResponse({ entry: [{ resource: observation('obs-2') }] }));
      await until(() => state() === StateManager.State.IDLE);

      expect(ids()).toEqual(['ds-1', 'obs-1', 'obs-2']);
      expect(lastSeen).toEqual(['ds-1', 'obs-1', 'obs-2']);
    });

    it('moves the sync progress along with each page', async () => {
      const { service, answerPage2, ids, state } = setUp();

      await service.loadUserData();
      await until(() => ids().includes('obs-1'));

      expect(get(service.syncProgress)).toEqual({ total: 1, done: 0, inProgress: 0.25 });
      // The dataset's own status carries the same estimate
      const datasetStatus = () => get(get(service.userResources).labs.upload['src-1'].status) as any;
      expect(datasetStatus()).toMatchObject({ state: StateManager.State.LOADING, progress: 0.25 });

      answerPage2(jsonResponse({ entry: [{ resource: observation('obs-2') }] }));
      await until(() => state() === StateManager.State.IDLE);
      await until(() => get(service.syncProgress).done === 1);

      expect(get(service.syncProgress)).toEqual({ total: 1, done: 1, inProgress: 0 });
      expect(get(service.syncing)).toBe(false);
    });

    it('treats a dataset that is partly shown as still loading', async () => {
      const { service, ids } = setUp();

      await service.loadUserData();
      await until(() => ids().includes('obs-1'));

      await expect(service.deleteDatasetFromServer('labs', 'upload', 'src-1')).rejects.toThrow(/currently loading/);
    });

    it('keeps showing an already loaded dataset until a reload has every page', async () => {
      const { service, answerPage2, ids, state } = setUp([observation('old')]);

      await service.loadUserData();
      await until(() => fetchMock.mock.calls.some(([url]: unknown[]) => url === PAGE_2));

      expect(ids()).toEqual(['ds-1', 'old']);
      expect(state()).toBe(StateManager.State.LOADING);
      // Progress still moves while the pages are held back from the screen
      expect(get(service.syncProgress).inProgress).toBe(0.25);

      answerPage2(jsonResponse({ entry: [{ resource: observation('obs-2') }] }));
      await until(() => state() === StateManager.State.IDLE);

      expect(ids()).toEqual(['ds-1', 'obs-1', 'obs-2']);
    });

    it('keeps a note and flag saved during a reload once the reloaded data replaces it', async () => {
      const { service, answerPage2, state } = setUp([observation('old')]);
      const serveSync = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
        init?.method === 'PUT' ? jsonResponse(JSON.parse(init.body as string)) : serveSync(url)
      );

      await service.loadUserData();
      await until(() => fetchMock.mock.calls.some(([url]: unknown[]) => url === PAGE_2));
      await service.saveResourceAnnotations(
        service.findDatasetResource('Observation', 'old')!,
        { flagged: true, note: 'Not mine' }
      );
      // The reload's copy of it was fetched before the save
      answerPage2(jsonResponse({ entry: [{ resource: observation('old') }] }));
      await until(() => state() === StateManager.State.IDLE);

      const reloaded = service.findDatasetResource('Observation', 'old')!;
      expect(getPatientNote(reloaded.resource)).toBe('Not mine');
      expect(isFlagged(reloaded.original_resource)).toBe(true);
      expect(reloaded.include).toBe(false);
    });

    it('keeps the pages already shown when a later page fails', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { service, answerPage2, ids, state } = setUp();

      await service.loadUserData();
      await until(() => ids().includes('obs-1'));
      answerPage2(jsonResponse({}, { ok: false, status: 500 }));
      await until(() => state() === StateManager.State.ERROR);

      expect(ids()).toEqual(['ds-1', 'obs-1']);
    });
  });

  describe('saveResourceAnnotations', () => {
    const URL = `${BASE}/Observation/obs-a`;
    const observation = (overrides: Record<string, unknown> = {}) =>
      ({ resourceType: 'Observation', id: 'obs-a', status: 'final', code: { text: 'Glucose' }, ...overrides }) as any;

    function setUp(resource = observation()) {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      service.addDatasetToUserResources(
        new ResourceCollection([datasetPatient('ds-1', 'labs', 'upload', 'src-1'), resource])
      );
      return { service, rh: service.findDatasetResource('Observation', 'obs-a')! };
    }

    // What the server sends back for a PUT: what was sent, as a new version
    const asSaved = (init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      return { ...body, meta: { ...body.meta, versionId: '2' } };
    };

    it('PUTs the resource with its flag and note and updates its helper in place', async () => {
      const { service, rh } = setUp();
      fetchMock.mockImplementation(async (_url: string, init: RequestInit) => jsonResponse(asSaved(init)));
      const versionBefore = get(annotationsVersion);

      await service.saveResourceAnnotations(rh, { flagged: true, note: '  Was resolved in 2021 ' });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(URL);
      expect(init.method).toBe('PUT');
      const sent = JSON.parse(init.body);
      expect(sent.code).toEqual({ text: 'Glucose' });
      expect(isFlagged(sent)).toBe(true);
      expect(getPatientNote(sent)).toBe('Was resolved in 2021');
      // The same helper, now with what the server saved
      expect(service.findDatasetResource('Observation', 'obs-a')).toBe(rh);
      expect(rh.resource.meta?.versionId).toBe('2');
      expect(rh.original_resource.meta?.versionId).toBe('2');
      expect(getPatientNote(rh.resource)).toBe('Was resolved in 2021');
      expect(rh.include).toBe(false);
      expect(get(annotationsVersion)).toBeGreaterThan(versionBefore);
    });

    it('removes the flag with a $meta-delete, since the server keeps tags across a PUT', async () => {
      const { service, rh } = setUp(withAnnotations(observation(), { flagged: true, note: 'Old note' }));
      const flagTag = rh.resource.meta!.tag![0];
      fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
        if (init.method === 'PUT') {
          // The flag is still there after the PUT
          const saved = asSaved(init);
          return jsonResponse({ ...saved, meta: { ...saved.meta, tag: [flagTag] } });
        }
        return jsonResponse({ resourceType: 'Parameters' });
      });

      await service.saveResourceAnnotations(rh, { flagged: false, note: 'New note' });

      expect(fetchMock.mock.calls.map(([url, init]: any[]) => [init.method, url])).toEqual([
        ['PUT', URL],
        ['POST', `${URL}/$meta-delete`]
      ]);
      const parameters = JSON.parse(fetchMock.mock.calls[1][1].body);
      expect(parameters.parameter[0].valueMeta.tag).toEqual([{ system: flagTag.system, code: flagTag.code }]);
      expect(isFlagged(rh.resource)).toBe(false);
      expect(getPatientNote(rh.resource)).toBe('New note');
      expect(rh.resource.meta?.versionId).toBe('2');
      expect(rh.include).toBe(true);
    });

    it('changes nothing and throws when the PUT fails', async () => {
      const { service, rh } = setUp();
      fetchMock.mockResolvedValue(jsonResponse({}, { ok: false, status: 403 }));

      await expect(service.saveResourceAnnotations(rh, { flagged: true, note: 'Note' })).rejects.toThrow(FHIRServiceError);

      expect(rh.resource.meta).toBeUndefined();
      expect(rh.include).toBe(true);
    });

    it('keeps the saved note and the flag, and throws, when only the $meta-delete fails', async () => {
      const { service, rh } = setUp(withAnnotations(observation(), { flagged: true, note: '' }));
      const flagTag = rh.resource.meta!.tag![0];
      fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
        if (init.method === 'PUT') {
          const saved = asSaved(init);
          return jsonResponse({ ...saved, meta: { ...saved.meta, tag: [flagTag] } });
        }
        return jsonResponse({}, { ok: false, status: 403 });
      });

      await expect(service.saveResourceAnnotations(rh, { flagged: false, note: 'Saved anyway' }))
        .rejects.toThrow(/flag could not be removed/);

      expect(getPatientNote(rh.resource)).toBe('Saved anyway');
      expect(isFlagged(rh.resource)).toBe(true);
      expect(rh.include).toBe(false);
    });

    it('uses what it sent when the saved resource cannot be read', async () => {
      const { service, rh } = setUp();
      fetchMock.mockResolvedValue({ ok: true, status: 200, json: vi.fn().mockRejectedValue(new SyntaxError('empty')) });

      await service.saveResourceAnnotations(rh, { flagged: false, note: 'A note' });

      expect(getPatientNote(rh.resource)).toBe('A note');
    });
  });

  describe('createDatasetOnServer', () => {
    it('returns the patient reference from a successful transaction', async () => {
      const service = new FHIRDataService(fakeAuth());
      const transactionResponse = { resourceType: 'Bundle', entry: [] };
      uploadBundleEntriesMock.mockResolvedValue(transactionResponse);
      getPatientReferenceFromTransactionResponseMock.mockResolvedValue('Patient/new-1');

      const result = await service.createDatasetOnServer([] as any);

      expect(result).toBe('Patient/new-1');
      expect(uploadBundleEntriesMock).toHaveBeenCalledWith([], 'access-token-1');
    });

    it('throws when the server returns an OperationOutcome', async () => {
      const service = new FHIRDataService(fakeAuth());
      uploadBundleEntriesMock.mockResolvedValue({ resourceType: 'OperationOutcome', issue: [{ diagnostics: 'bad' }] });

      await expect(service.createDatasetOnServer([] as any)).rejects.toBeInstanceOf(FHIRServiceError);
    });
  });

  describe('deleteDatasetFromServer / deleteDataset', () => {
    function setUpDataset(service: FHIRDataService) {
      const masterPatient = taggedPatient({
        id: 'master-1',
        link: [{ other: { reference: 'Patient/ds-1' }, type: 'seealso' }]
      });
      service.setMasterPatient(masterPatient);
      const collection = new ResourceCollection(datasetPatient('ds-1', 'labs', 'upload', 'src-1'));
      service.addDatasetToUserResources(collection);
      return collection;
    }

    it('does nothing when the dataset does not exist', async () => {
      const service = new FHIRDataService(fakeAuth());
      await expect(service.deleteDatasetFromServer('labs', 'upload', 'missing')).resolves.toBeUndefined();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('refuses to delete a dataset that is currently loading', async () => {
      const service = new FHIRDataService(fakeAuth());
      setUpDataset(service);
      const dataset = get(service.userResources).labs.upload['src-1'];
      dataset.status.set({ state: StateManager.State.LOADING });

      await expect(service.deleteDatasetFromServer('labs', 'upload', 'src-1')).rejects.toThrow(/loading/);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('throws when the master patient has no linked datasets', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      const collection = new ResourceCollection(datasetPatient('ds-1', 'labs', 'upload', 'src-1'));
      service.addDatasetToUserResources(collection);

      await expect(service.deleteDatasetFromServer('labs', 'upload', 'src-1')).rejects.toThrow(/no linked datasets/);
    });

    it('throws when the dataset is not among the master patient links', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(
        taggedPatient({ id: 'master-1', link: [{ other: { reference: 'Patient/someone-else' }, type: 'seealso' }] })
      );
      const collection = new ResourceCollection(datasetPatient('ds-1', 'labs', 'upload', 'src-1'));
      service.addDatasetToUserResources(collection);

      await expect(service.deleteDatasetFromServer('labs', 'upload', 'src-1')).rejects.toThrow(/does not exist in patient records/);
    });

    it('removes the link from the master patient then cascade-deletes the dataset', async () => {
      const service = new FHIRDataService(fakeAuth());
      setUpDataset(service);
      const updatedMasterPatient = taggedPatient({ id: 'master-1' });
      fetchMock
        .mockResolvedValueOnce(jsonResponse(updatedMasterPatient)) // PUT master patient (link removed)
        .mockResolvedValueOnce(jsonResponse({ resourceType: 'Bundle', total: 0 })) // no patient still links to it
        .mockResolvedValueOnce({ ok: true, text: vi.fn().mockResolvedValue('') }); // DELETE dataset

      await service.deleteDatasetFromServer('labs', 'upload', 'src-1');

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/Patient/master-1`);
      expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'PUT' });
      expect(fetchMock.mock.calls[1][0]).toBe(`${BASE}/Patient?link=${encodeURIComponent('Patient/ds-1')}&_summary=count`);
      expect(fetchMock.mock.calls[2][0]).toBe(`${BASE}/Patient/ds-1?_cascade=delete`);
      expect(fetchMock.mock.calls[2][1]).toMatchObject({ method: 'DELETE' });
    });

    it('refuses to cascade-delete when a patient still links to the dataset', async () => {
      const service = new FHIRDataService(fakeAuth());
      setUpDataset(service);
      fetchMock
        .mockResolvedValueOnce(jsonResponse(taggedPatient({ id: 'master-1' }))) // PUT master patient
        .mockResolvedValueOnce(jsonResponse({ resourceType: 'Bundle', total: 1 })); // still linked server-side

      await expect(service.deleteDatasetFromServer('labs', 'upload', 'src-1')).rejects.toBeInstanceOf(FHIRServiceError);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('_cascade=delete'))).toBe(false);
    });

    it('refuses to cascade-delete when the link check itself fails', async () => {
      const service = new FHIRDataService(fakeAuth());
      setUpDataset(service);
      fetchMock
        .mockResolvedValueOnce(jsonResponse(taggedPatient({ id: 'master-1' })))
        .mockResolvedValueOnce(jsonResponse({}, { ok: false, status: 500 }));

      await expect(service.deleteDatasetFromServer('labs', 'upload', 'src-1')).rejects.toBeInstanceOf(FHIRServiceError);
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('_cascade=delete'))).toBe(false);
    });

    it('serializes concurrent deletes so one cannot restore a link the other removed', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(
        taggedPatient({
          id: 'master-1',
          link: [
            { other: { reference: 'Patient/ds-1' }, type: 'seealso' },
            { other: { reference: 'Patient/ds-2' }, type: 'seealso' }
          ]
        })
      );
      service.addDatasetToUserResources(new ResourceCollection(datasetPatient('ds-1', 'labs', 'upload', 'src-1')));
      service.addDatasetToUserResources(new ResourceCollection(datasetPatient('ds-2', 'labs', 'upload', 'src-2')));

      // Echo each PUT body back as the saved resource; answer everything else as "no links / deleted"
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (init?.method === 'PUT') return jsonResponse(JSON.parse(init.body as string));
        if (String(url).includes('_summary=count')) return jsonResponse({ resourceType: 'Bundle', total: 0 });
        return { ok: true, text: vi.fn().mockResolvedValue('') };
      });

      await Promise.all([
        service.deleteDatasetFromServer('labs', 'upload', 'src-1'),
        service.deleteDatasetFromServer('labs', 'upload', 'src-2')
      ]);

      const puts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT');
      const lastPutBody = JSON.parse(puts[puts.length - 1][1].body);
      expect(lastPutBody.link).toBeUndefined();
      expect(get(service.masterPatient).resource.link).toBeUndefined();
    });

    it('wraps a failed cascade delete in a FHIRServiceError', async () => {
      const service = new FHIRDataService(fakeAuth());
      setUpDataset(service);
      fetchMock
        .mockResolvedValueOnce(jsonResponse(taggedPatient({ id: 'master-1' })))
        .mockResolvedValueOnce(jsonResponse({ resourceType: 'Bundle', total: 0 })) // no patient still links to it
        .mockResolvedValueOnce({ ok: false, text: vi.fn().mockResolvedValue('server error') });

      await expect(service.deleteDatasetFromServer('labs', 'upload', 'src-1')).rejects.toBeInstanceOf(FHIRServiceError);
    });

    it('deleteDataset removes the local entry only after a successful server delete', async () => {
      const service = new FHIRDataService(fakeAuth());
      setUpDataset(service);
      fetchMock
        .mockResolvedValueOnce(jsonResponse(taggedPatient({ id: 'master-1' })))
        .mockResolvedValueOnce(jsonResponse({ resourceType: 'Bundle', total: 0 })) // no patient still links to it
        .mockResolvedValueOnce({ ok: true, text: vi.fn().mockResolvedValue('') });

      await service.deleteDataset('labs', 'upload', 'src-1');

      expect(service.datasetExists('labs', 'upload', 'src-1')).toBe(false);
    });

    it('deleteDataset leaves the local entry in place and rethrows when the server delete fails', async () => {
      const service = new FHIRDataService(fakeAuth());
      setUpDataset(service);
      fetchMock
        .mockResolvedValueOnce(jsonResponse(taggedPatient({ id: 'master-1' })))
        .mockResolvedValueOnce(jsonResponse({ resourceType: 'Bundle', total: 0 })) // no patient still links to it
        .mockResolvedValueOnce({ ok: false, text: vi.fn().mockResolvedValue('server error') });

      await expect(service.deleteDataset('labs', 'upload', 'src-1')).rejects.toBeInstanceOf(FHIRServiceError);
      expect(service.datasetExists('labs', 'upload', 'src-1')).toBe(true);
    });
  });

  describe('prepareImport', () => {
    const event = (resources: any[]) => ({
      resources,
      category: 'labs',
      method: 'upload',
      source: 'src-1',
      sourceName: 'Src One'
    });

    it('normalizes the import without uploading or touching the network', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));

      const prepared = await service.prepareImport(event([{ resourceType: 'Observation', id: 'obs-1', subject: { reference: 'Patient/p' } }]));

      expect(prepared.dataset.source).toBe('src-1');
      expect(prepared.resources.map((r) => r.resourceType).sort()).toEqual(['Observation', 'Patient']);
      expect(prepared.entries).toHaveLength(prepared.resources.length);
      expect(uploadBundleEntriesMock).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(service.datasetExists('labs', 'upload', 'src-1')).toBe(false);
    });

    it('leaves out resources that nothing linked to the patient refers to', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));

      // e.g. an IPS bundle's Composition (not imported) was the only thing referencing org-2
      const prepared = await service.prepareImport(
        event([
          { resourceType: 'Patient', id: 'pat-1' },
          { resourceType: 'Observation', id: 'obs-1', subject: { reference: 'Patient/pat-1' }, performer: [{ reference: 'Organization/org-1' }] },
          { resourceType: 'Organization', id: 'org-1' },
          { resourceType: 'Organization', id: 'org-2' }
        ])
      );

      expect(prepared.resources.map((r: any) => r.id)).toEqual(['pat-1', 'obs-1', 'org-1']);
    });

    it('has no diff when the dataset is new', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));

      const prepared = await service.prepareImport(event([{ resourceType: 'Observation', id: 'obs-1', subject: { reference: 'Patient/p' } }]));

      expect(prepared.diff).toBeUndefined();
      expect(prepared.existingDataset).toBe('none');
    });

    it('diffs against the dataset being replaced, after extraction', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      const system = (type: string) => `urn:test:source:src-1/${type}`;
      const existingCollection = new ResourceCollection([
        datasetPatient('p-old', 'labs', 'upload', 'src-1', 'Src One'),
        { resourceType: 'Observation', id: 'old-kept', valueString: 'before', identifier: [{ system: system('Observation'), value: 'kept' }] } as any,
        { resourceType: 'Observation', id: 'old-gone', identifier: [{ system: system('Observation'), value: 'gone' }] } as any
      ]);
      service.addDatasetToUserResources(existingCollection);
      vi.spyOn(service, 'extractResourcesFromQuestionnaireResponses').mockResolvedValue([
        { resourceType: 'Observation', id: 'x1', subject: { reference: 'Patient/p' }, identifier: [{ system: system('Observation'), value: 'qr-1:Observation:0' }] } as any
      ]);

      const prepared = await service.prepareImport(
        event([
          { resourceType: 'Observation', id: 'kept', subject: { reference: 'Patient/p' }, valueString: 'after' },
          { resourceType: 'QuestionnaireResponse', id: 'qr-1', status: 'completed', subject: { reference: 'Patient/p' } }
        ])
      );

      expect(prepared.existingDataset).toBe('loaded');
      expect(prepared.diff!.updated.map((p) => (p.existing as any).id)).toEqual(['old-kept']);
      expect(prepared.diff!.removed.map((r: any) => r.id)).toEqual(['old-gone']);
      expect(prepared.diff!.added.map((r: any) => r.resourceType).sort()).toEqual(['Observation', 'QuestionnaireResponse']);
    });

    it('carries flags and notes over to the resources that replace annotated ones', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      const system = 'urn:test:source:src-1/Observation';
      const existing = (id: string, value: string) =>
        ({ resourceType: 'Observation', id, identifier: [{ system, value }] }) as any;
      service.addDatasetToUserResources(new ResourceCollection([
        datasetPatient('p-old', 'labs', 'upload', 'src-1', 'Src One'),
        withAnnotations(existing('old-a', 'a'), { flagged: true, note: 'Not mine' }),
        withAnnotations(existing('old-b', 'b'), { flagged: false, note: 'Their own note is kept' })
      ]));

      const prepared = await service.prepareImport(event([
        { resourceType: 'Observation', id: 'a', subject: { reference: 'Patient/p' }, valueString: 'changed' },
        withAnnotations({ resourceType: 'Observation', id: 'b', subject: { reference: 'Patient/p' } } as any, { flagged: false, note: 'Imported note' }),
        { resourceType: 'Observation', id: 'c', subject: { reference: 'Patient/p' } }
      ]));

      const byId = (id: string) => prepared.resources.find((r) => r.id === id)!;
      expect(isFlagged(byId('a'))).toBe(true);
      expect(getPatientNote(byId('a'))).toBe('Not mine');
      expect(getPatientNote(byId('b'))).toBe('Imported note');
      expect(isFlagged(byId('c'))).toBe(false);
      expect(getPatientNote(byId('c'))).toBeUndefined();
      // Annotations aren't content, so an otherwise unchanged resource still counts as unchanged
      expect(prepared.diff!.unchanged.map((p) => p.incoming.id)).toEqual(['b']);
    });

    describe('while existing data is still loading in', () => {
      const system = 'urn:test:source:src-1/Observation';
      const existingObservation = () =>
        ({ resourceType: 'Observation', id: 'old', identifier: [{ system, value: 'kept' }] }) as any;
      const incoming = { resourceType: 'Observation', id: 'kept', subject: { reference: 'Patient/p' } };

      it('waits for the user data to finish loading before diffing', async () => {
        const service = new FHIRDataService(fakeAuth());
        service.setMasterPatient(taggedPatient({ id: 'master-1' }));
        service.loading.set(true);

        let settled = false;
        const preparedPromise = service.prepareImport(event([incoming])).then((prepared) => {
          settled = true;
          return prepared;
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(settled).toBe(false);

        service.addDatasetToUserResources(
          new ResourceCollection([datasetPatient('p-old', 'labs', 'upload', 'src-1', 'Src One'), existingObservation()])
        );
        service.loading.set(false);

        const prepared = await preparedPromise;
        expect(prepared.diff!.added).toEqual([]);
        expect(prepared.diff!.unchanged).toHaveLength(1);
      });

      it("waits for the dataset's full contents to replace its seed", async () => {
        const service = new FHIRDataService(fakeAuth());
        service.setMasterPatient(taggedPatient({ id: 'master-1' }));
        const patient = datasetPatient('p-old', 'labs', 'upload', 'src-1', 'Src One');
        const { status } = service.addDatasetToUserResources(new ResourceCollection([patient]));
        status.set({ state: StateManager.State.LOADING });

        let settled = false;
        const preparedPromise = service.prepareImport(event([incoming])).then((prepared) => {
          settled = true;
          return prepared;
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(settled).toBe(false);

        // What syncDataset does when the fetch completes: swap in the loaded dataset
        service.addDatasetToUserResources(new ResourceCollection([patient, existingObservation()]));

        const prepared = await preparedPromise;
        expect(prepared.diff!.added).toEqual([]);
        expect(prepared.diff!.unchanged).toHaveLength(1);
      });

      it('has no diff when the existing dataset failed to load', async () => {
        const service = new FHIRDataService(fakeAuth());
        service.setMasterPatient(taggedPatient({ id: 'master-1' }));
        const { status } = service.addDatasetToUserResources(
          new ResourceCollection([datasetPatient('p-old', 'labs', 'upload', 'src-1', 'Src One')])
        );
        status.set({ state: StateManager.State.ERROR });

        const prepared = await service.prepareImport(event([incoming]));

        expect(prepared.existingDataset).toBe('failed');
        expect(prepared.diff).toBeUndefined();
      });
    });

    it('folds resources extracted from QuestionnaireResponses into the result', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      const extracted = { resourceType: 'Observation', id: 'extracted-1', subject: { reference: 'Patient/p' } } as any;
      const extractSpy = vi
        .spyOn(service, 'extractResourcesFromQuestionnaireResponses')
        .mockResolvedValue([extracted]);

      const prepared = await service.prepareImport(
        event([{ resourceType: 'QuestionnaireResponse', id: 'qr-1', status: 'completed', subject: { reference: 'Patient/p' } }])
      );

      expect(extractSpy).toHaveBeenCalledTimes(1);
      expect(prepared.resources).toContain(extracted);
      expect(prepared.resources.some((r) => r.resourceType === 'QuestionnaireResponse')).toBe(true);
    });

    it('keeps the normalized resources when extraction yields nothing', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      vi.spyOn(service, 'extractResourcesFromQuestionnaireResponses').mockResolvedValue(undefined);

      const prepared = await service.prepareImport(
        event([{ resourceType: 'QuestionnaireResponse', id: 'qr-1', status: 'completed', subject: { reference: 'Patient/p' } }])
      );

      expect(prepared.resources.map((r) => r.resourceType).sort()).toEqual(['Patient', 'QuestionnaireResponse']);
    });

    it('does not attempt extraction when there are no QuestionnaireResponses', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      const extractSpy = vi.spyOn(service, 'extractResourcesFromQuestionnaireResponses');

      await service.prepareImport(event([{ resourceType: 'Observation', id: 'obs-1', subject: { reference: 'Patient/p' } }]));

      expect(extractSpy).not.toHaveBeenCalled();
    });
  });

  describe('addOrReplaceDataset', () => {
    function transactionResponseFor(patientReference: string) {
      return { resourceType: 'Bundle', entry: [{ response: { location: `${patientReference}/_history/1` } }] };
    }

    it('normalizes, uploads, links, and pulls back a brand-new dataset', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));

      uploadBundleEntriesMock.mockResolvedValue(transactionResponseFor('Patient/new-1'));
      getPatientReferenceFromTransactionResponseMock.mockResolvedValue('Patient/new-1');

      // The $everything pull-back returns the dataset's own patient (a different id
      // than the master patient) alongside the uploaded observation.
      const datasetPatientResource = datasetPatient('new-1', 'labs', 'upload', 'src-1', 'Src One');
      const finalObservation = { resourceType: 'Observation', id: 'obs-1' };
      fetchMock
        .mockResolvedValueOnce(jsonResponse(taggedPatient({ id: 'master-1', link: [{ other: { reference: 'Patient/new-1' }, type: 'seealso' }] }))) // link PUT
        .mockResolvedValueOnce(
          jsonResponse({ entry: [{ resource: datasetPatientResource }, { resource: finalObservation }] })
        ); // $everything pull-back

      await service.addOrReplaceDataset({
        resources: [{ resourceType: 'Observation', id: 'obs-1', subject: { reference: 'Patient/p' } } as any],
        category: 'labs',
        method: 'upload',
        source: 'src-1',
        sourceName: 'Src One'
      });

      expect(uploadBundleEntriesMock).toHaveBeenCalledTimes(1);
      const uploadedEntries = uploadBundleEntriesMock.mock.calls[0][0];
      expect(uploadedEntries.every((e: any) => e.fullUrl?.startsWith('urn:uuid:'))).toBe(true);

      const dataset = get(service.userResources).labs.upload['src-1'];
      expect(get(dataset.status)).toEqual({ state: StateManager.State.IDLE });
      expect(dataset.collection.getFHIRResources().map((r: any) => r.resourceType).sort()).toEqual([
        'Observation',
        'Patient'
      ]);
    });

    it('uploads a previously prepared import, including user changes, without preparing again', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));

      uploadBundleEntriesMock.mockResolvedValue(transactionResponseFor('Patient/new-1'));
      getPatientReferenceFromTransactionResponseMock.mockResolvedValue('Patient/new-1');
      fetchMock
        .mockResolvedValueOnce(jsonResponse(taggedPatient({ id: 'master-1' }))) // link PUT
        .mockResolvedValueOnce(
          jsonResponse({ entry: [{ resource: datasetPatient('new-1', 'labs', 'upload', 'src-1', 'Src One') }] })
        ); // $everything pull-back

      const dataset = {
        resources: [{ resourceType: 'Observation', id: 'obs-1', subject: { reference: 'Patient/p' } } as any],
        category: 'labs',
        method: 'upload',
        source: 'src-1',
        sourceName: 'Src One'
      };
      const prepared = await service.prepareImport(dataset);
      const prepareSpy = vi.spyOn(service, 'prepareImport');

      // Simulate the review step changing the resource list
      prepared.resources = [...prepared.resources, { resourceType: 'Observation', id: 'obs-2' } as any];

      await service.addOrReplaceDataset(dataset, prepared);

      expect(prepareSpy).not.toHaveBeenCalled();
      const uploadedEntries = uploadBundleEntriesMock.mock.calls[0][0];
      const uploadedIds = uploadedEntries.map((e: any) => e.resource.id);
      expect(uploadedIds).toEqual(expect.arrayContaining(['obs-1', 'obs-2']));
      expect(uploadedEntries.every((e: any) => e.fullUrl?.startsWith('urn:uuid:'))).toBe(true);
    });

    it('marks the optimistic dataset as errored (without removing it) when the upload fails', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));
      uploadBundleEntriesMock.mockResolvedValue({ resourceType: 'OperationOutcome', issue: [] });

      await expect(
        service.addOrReplaceDataset({
          resources: [{ resourceType: 'Observation', id: 'obs-1', subject: { reference: 'Patient/p' } } as any],
          category: 'labs',
          method: 'upload',
          source: 'src-1',
          sourceName: 'Src One'
        })
      ).rejects.toBeInstanceOf(FHIRServiceError);

      const dataset = get(service.userResources).labs?.upload?.['src-1'];
      expect(dataset).toBeDefined();
      expect(get(dataset.status)).toEqual(expect.objectContaining({ state: StateManager.State.ERROR }));
    });

    it('rolls back the created dataset when linking it to the master patient fails', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));

      uploadBundleEntriesMock.mockResolvedValue(transactionResponseFor('Patient/new-1'));
      getPatientReferenceFromTransactionResponseMock.mockResolvedValue('Patient/new-1');

      fetchMock
        .mockRejectedValueOnce(new Error('link PUT failed')) // createOrUpdateMasterPatient (add link)
        .mockResolvedValueOnce(jsonResponse(taggedPatient({ id: 'master-1' }))) // removeLinkFromMasterPatient PUT
        .mockResolvedValueOnce(jsonResponse({ resourceType: 'Bundle', total: 0 })) // no patient still links to it
        .mockResolvedValueOnce({ ok: true, text: vi.fn().mockResolvedValue('') }); // cascade delete of Patient/new-1

      await expect(
        service.addOrReplaceDataset({
          resources: [{ resourceType: 'Observation', id: 'obs-1', subject: { reference: 'Patient/p' } } as any],
          category: 'labs',
          method: 'upload',
          source: 'src-1',
          sourceName: 'Src One'
        })
      ).rejects.toBeInstanceOf(FHIRServiceError);

      expect(service.datasetExists('labs', 'upload', 'src-1')).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(4);
      expect(fetchMock.mock.calls[3][0]).toBe(`${BASE}/Patient/new-1?_cascade=delete`);
      expect(fetchMock.mock.calls[3][1]).toMatchObject({ method: 'DELETE' });
    });

    it('aborts the cascade delete when the link removal itself cannot be confirmed', async () => {
      const service = new FHIRDataService(fakeAuth());
      service.setMasterPatient(taggedPatient({ id: 'master-1' }));

      uploadBundleEntriesMock.mockResolvedValue(transactionResponseFor('Patient/new-1'));
      getPatientReferenceFromTransactionResponseMock.mockResolvedValue('Patient/new-1');

      fetchMock
        .mockRejectedValueOnce(new Error('link PUT failed')) // createOrUpdateMasterPatient (add link)
        .mockRejectedValueOnce(new Error('link removal PUT also failed')); // removeLinkFromMasterPatient PUT

      await expect(
        service.addOrReplaceDataset({
          resources: [{ resourceType: 'Observation', id: 'obs-1', subject: { reference: 'Patient/p' } } as any],
          category: 'labs',
          method: 'upload',
          source: 'src-1',
          sourceName: 'Src One'
        })
      ).rejects.toBeInstanceOf(FHIRServiceError);

      // Only the two link-write attempts happened — no cascade-delete fetch, since we
      // can't confirm whether the master patient actually references Patient/new-1.
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });
});
