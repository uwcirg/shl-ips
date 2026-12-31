/**
 * Class that encapsulates the data for a user including their demographics and associated resources stored in the intermediate FHIR server.
 * 
 * @property {Writable<Record<string, ResourceCollection>>} userResources - The user's saved fhir resources
 * @property {UserDemographics} demographics - The user's demographic form information
 * @property {Writable<boolean>} patientFound - Whether or not the master patient was fetched from the FHIR server
 * 
 * @function loadUserData - Load in the user's FHIR data
 * @function syncDemographicsToPatient - Sync the user's demographics form data to the FHIR server
 * @function demographicsMatchPatient - Determine if the demographics form data matches the current patient
 * @function saveDemographicsAsPatient - Create or update a patient resource on the FHIR server based on the demographic store
 */

import { get, writable, derived, type Readable, type Writable } from "svelte/store";
import { ResourceCollection } from "$lib/utils/ResourceCollection";
import {
  INTERMEDIATE_FHIR_SERVER_BASE,
  IDENTIFIER_SYSTEM
} from "$lib/config/config";
import type { IAuthService, ResourceRetrieveEvent, UserDemographics } from "$lib/utils/types";
import { ResourceHelper } from "$lib/utils/ResourceHelper";
import type { Bundle, BundleEntry, Meta, Patient, Resource } from "fhir/r4";
import { constructPatientResource, getDemographicsFromPatient, fetchEverything, missingReferenceTargets } from "$lib/utils/util";
import { uploadBundleEntries, getPatientReferenceFromTransactionResponse } from "$lib/utils/resourceUploader";
import { StateManager, type State } from "$lib/utils/StateManager";
import { prepareImportedResources, entriesToResources, reconcileResourcesWithOriginalEntries, finalizeForUpload, diffDataset, matchBySourceIdentifier, pruneUnlinkedEntries, stampExtractedResources } from "$lib/utils/importNormalization";
import type { DatasetDiff, NormalizedBundleEntry, NormalizedIdEntry } from "$lib/utils/importNormalization";
import { extractResourcesFromQuestionnaireResponse } from "./sdcClient";
import {
  applyAnnotationsInPlace,
  copyAnnotations,
  getPatientNote,
  isFlagged,
  withAnnotations,
  type ResourceAnnotations
} from "$lib/utils/resourceAnnotations";
import { USER_FLAG_CODE, USER_FLAG_SYSTEM } from "$lib/config/annotations";

export interface SyncProgress {
  total: number;      // datasets being synced
  done: number;       // datasets finished, successfully or not
  inProgress: number; // estimated share of the unfinished datasets already loaded, in datasets
}

// The server doesn't say how many pages a dataset has, so each page moves a dataset's progress
// this share of the rest of the way: 25%, 44%, 58%, ... until its last page completes it.
const PAGE_PROGRESS_REMAINING = 0.75;

// Resources a Patient/$everything left out are searched for by _id: this many ids to a search,
// and this many searches at once
const IDS_PER_REFERENCE_SEARCH = 100;
const REFERENCE_SEARCH_CONCURRENCY = 4;
// Rounds of fetching left-out resources: the first fetches what the dataset references, the next
// what those fetched resources reference in turn (e.g. a Medication's manufacturer)
const REFERENCE_FETCH_ROUNDS = 2;

// Runs task on every item, at most limit at a time
async function forEachWithConcurrency<T>(items: T[], limit: number, task: (item: T) => Promise<void>) {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      await task(items[next++]);
    }
  });
  await Promise.all(workers);
}

export interface PreparedImport {
  dataset: ResourceRetrieveEvent;
  entries: NormalizedIdEntry[];
  resources: Resource[];
  // Whether this import replaces an existing dataset, and if so whether it could be loaded to compare against
  existingDataset: 'none' | 'loaded' | 'failed';
  // Comparison with the dataset this import will replace; only present when it is 'loaded'
  diff?: DatasetDiff;
}

export class FHIRServiceError extends Error {
  constructor(
    userMessage: string,
    public readonly operation: string,
    public readonly cause?: unknown
  ) {
    super(userMessage);
    this.name = 'FHIRServiceError';
  }
}

// Thrown when a write to the master patient may or may not have been applied
// server-side (e.g. the server accepted the write but the response body
// couldn't be read, or the connection dropped before a response arrived).
// Callers must not treat this the same as a confirmed failed write.
export class MasterPatientWriteUncertainError extends FHIRServiceError {
  constructor(userMessage: string, operation: string, cause?: unknown) {
    super(userMessage, operation, cause);
    this.name = 'MasterPatientWriteUncertainError';
  }
}

export class FHIRDataService {
  auth: IAuthService;

  // {[Category] -> [Method] -> [Source] -> { status: StateManager, collection: ResourceCollection }}
  userResources: Writable<Record<string, Record<string, Record<string, { status: StateManager, collection: ResourceCollection}>>>>;

  masterPatient: Writable<ResourceHelper>;
  demographics: Writable<UserDemographics>;
  patientLinks: Readable<Array<any>>;
  loading: Writable<boolean>;
  // Progress of the background fetch of each dataset's full data after the initial seed: how many
  // datasets are being synced, how many of those have finished (successfully or not), and an
  // estimate of how far along the unfinished ones are (in datasets, so done + inProgress < total
  // until all are done)
  syncProgress: Writable<SyncProgress>;
  // True from the start of loading until every dataset has finished syncing
  syncing: Readable<boolean>;
  // Whether the first pass (the datasets' patients and metadata) has finished, successfully or not.
  // Until then it isn't known which datasets exist.
  seeded: Writable<boolean>;
  // Datasets (as `category|method|source`) whose full data has not finished loading in yet
  private syncPending: Writable<Set<string>>;
  // How far along each dataset still syncing is, from 0 to 1, by `category|method|source`
  private syncFractions = new Map<string, number>();
  // Datasets whose sync has not started yet
  private syncQueue: Array<{ category: string, method: string, source: string }> = [];
  // Syncs of prioritized datasets that are in flight
  private activePrioritySyncs = 0;
  // Datasets of these `category|method` pairs are synced ahead of the rest
  private priorities = new Map<string, number>();

  // Tail of the queue that serializes master patient read-modify-write updates
  private masterPatientWriteQueue: Promise<unknown> = Promise.resolve();

  // Annotations saved while a dataset was reloading, by `category|method|source` and then
  // `Type/id`: the reload's data may have been fetched before the save, so they are applied to it
  // before it replaces what is on screen (see syncDataset)
  private pendingAnnotationSaves = new Map<string, Map<string, Meta | undefined>>();

  constructor(auth: IAuthService) {
    this.auth = auth;
    this.userResources = writable({});
    this.masterPatient = writable(null);
    this.demographics = writable({});
    this.patientLinks = derived(this.masterPatient, ($masterPatient) => $masterPatient?.resource?.link ?? []);
    this.loading = writable(false);
    this.syncProgress = writable({ total: 0, done: 0, inProgress: 0 });
    this.seeded = writable(false);
    this.syncPending = writable(new Set());
    this.syncing = derived(
      [this.loading, this.syncProgress],
      ([$loading, $progress]) => $loading || $progress.done < $progress.total
    );
  }

  // Get the cached, fetched, or newly created master patient
  async getOrCreateMasterPatient(): Promise<ResourceHelper> {
    return (
      get(this.masterPatient) ??
      await this.fetchAuthUserPatient() ??
      await this.createOrUpdateMasterPatient(this.generateMasterPatientFromAuth())
    );
  }

  // Set the master patient to the given patient resource and update the demographics store
  setMasterPatient(patient: Patient): ResourceHelper {
    this.masterPatient.set(new ResourceHelper(patient));
    this.syncDemographicsToPatient();
    return get(this.masterPatient);
  }

  getAllResourceCollections(): ResourceCollection[] {
    let resources = get(this.userResources);
    const collections = function* () {
      for (const category in resources) {
        for(const method in resources[category]) {
          for (const source in resources[category][method]) {
            yield resources[category][method][source].collection;
          }
        }
      }
    }
    return Array.from(collections());
  }

  async loadUserData(): Promise<void> {
    let resourceCollections = this.getAllResourceCollections();
    if (resourceCollections.length === 0) {
      this.loading.set(true);
      // Load bare minimum for datasets to be operated on
      resourceCollections = await this.seedUserResources().catch((error) => {
        this.loading.set(false);
        this.seeded.set(true);
        throw new FHIRServiceError('Unable to load health data', 'loadUserData', error);
      }) ?? [];
    }
    resourceCollections.map((collection) => this.addDatasetToUserResources(collection));

    // Finish loading datasets. What is pending is recorded before the first pass is reported as
    // done, so a page waiting on its own dataset never sees a gap between the two.
    const datasets = resourceCollections.map((collection) => collection.getTags());
    this.syncFractions.clear();
    this.syncProgress.set({ total: datasets.length, done: 0, inProgress: 0 });
    this.syncPending.set(new Set(datasets.map(({ category, method, source }) => `${category}|${method}|${source}`)));
    this.loading.set(false);
    this.seeded.set(true);
    this.syncQueue.push(...datasets.map(({ category, method, source }) => ({ category, method, source })));
    this.pumpSyncQueue();
  }

  /**
   * Whether the first pass of loading has not finished yet, so it isn't known what data exists.
   */
  get firstPassLoading(): Readable<boolean> {
    return derived([this.seeded, this.loading], ([$seeded, $loading]) => !$seeded || $loading);
  }

  /**
   * Whether any dataset of the given category and method is still loading in. False once the
   * first pass is done and there is no such dataset, or all of them have finished.
   */
  datasetsLoading(category: string, method: string): Readable<boolean> {
    const prefix = `${category}|${method}|`;
    return derived(this.syncPending, ($pending) => [...$pending].some((key) => key.startsWith(prefix)));
  }

  /**
   * Syncs datasets of the given category and method ahead of the others, including ones whose
   * sync has not started yet. Returns a function that removes the priority again.
   */
  prioritizeDatasets(category: string, method: string): () => void {
    const key = `${category}|${method}`;
    this.priorities.set(key, (this.priorities.get(key) ?? 0) + 1);
    return () => {
      const remaining = (this.priorities.get(key) ?? 1) - 1;
      if (remaining > 0) this.priorities.set(key, remaining);
      else this.priorities.delete(key);
      // Without a priority, datasets that were held back no longer need to wait
      this.pumpSyncQueue();
    };
  }

  // Starts queued dataset syncs. Prioritized datasets start right away, and the rest wait until
  // those have finished, then all start at once. With no prioritized dataset, everything starts
  // at once.
  private pumpSyncQueue(): void {
    const isPriority = ({ category, method }: { category: string, method: string }) =>
      this.priorities.has(`${category}|${method}`);
    const start = (dataset: { category: string, method: string, source: string }, priority: boolean) => {
      if (priority) this.activePrioritySyncs++;
      this.syncDataset(dataset.category, dataset.method, dataset.source).finally(() => {
        if (priority) this.activePrioritySyncs--;
        this.syncPending.update((pending) => {
          const remaining = new Set(pending);
          remaining.delete(`${dataset.category}|${dataset.method}|${dataset.source}`);
          return remaining;
        });
        this.syncFractions.delete(`${dataset.category}|${dataset.method}|${dataset.source}`);
        this.syncProgress.update((progress) => ({
          ...progress,
          done: progress.done + 1,
          inProgress: this.sumSyncFractions()
        }));
        this.pumpSyncQueue();
      });
    };

    const priorityDatasets = this.syncQueue.filter(isPriority);
    this.syncQueue = this.syncQueue.filter((dataset) => !isPriority(dataset));
    priorityDatasets.forEach((dataset) => start(dataset, true));

    if (this.priorities.size === 0 || this.activePrioritySyncs === 0) {
      const rest = this.syncQueue;
      this.syncQueue = [];
      rest.forEach((dataset) => start(dataset, false));
    }
  }

  private async seedUserResources(): Promise<Array<ResourceCollection> | undefined> {
    let patient: ResourceHelper = await this.getOrCreateMasterPatient();
    let patientLinks = patient.resource.link;
    if (!(patientLinks?.length > 0)) {
      return [];
    }
  
    let patientResults = await Promise.allSettled(
      patientLinks.map(async (link) => {
        const datasetPatientReference = link.other.reference;
        const token = await this.auth.getAccessToken();
  
        const response = await fetch(`${INTERMEDIATE_FHIR_SERVER_BASE}/${datasetPatientReference}`, {
          cache: "no-cache",
          headers: { "Authorization": `Bearer ${token}` }
        });
  
        if (!response.ok) {
          // Causes this promise to count as 'rejected' in allSettled
          throw new Error(`Failed to fetch ${datasetPatientReference}: ${response.status} ${response.statusText}`);
        }
  
        const data = await response.json();
  
        // Guard against FHIR OperationOutcome slipping through (some servers return 200 + OperationOutcome)
        if (data.resourceType === 'OperationOutcome') {
          throw new Error(`OperationOutcome for ${datasetPatientReference}: ${data.issue?.[0]?.diagnostics ?? 'unknown error'}`);
        }
  
        return new ResourceCollection(data);
      })
    );
  
    const patientOnlyDatasets = patientResults
      .filter((result): result is PromiseFulfilledResult<ResourceCollection> =>
        result.status === 'fulfilled' && result.value !== undefined
      )
      .map((result) => result.value);
  
    patientResults
      .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      .forEach((result) => console.warn('Failed to load dataset:', result.reason));
  
    return await this.deduplicateCollections(patientOnlyDatasets);
  }
  
  private async deduplicateCollections(collections: ResourceCollection[]): Promise<ResourceCollection[]> {
    // Group by category|method|source
    const getKey = (collection: ResourceCollection) => {
      const { category, method, source } = collection.getTags();
      return `${category}|${method}|${source}`;
    }
    const grouped: Record<string, ResourceCollection[]> = {};
    for (const collection of collections) {
      const key = getKey(collection);
      grouped[key] = [...(grouped[key] ?? []), collection];
    }

    const isDuplicated = (collections: ResourceCollection[]) => collections.length > 1;
    const duplicates: ResourceCollection[][] = Object.values(grouped).filter((group) => isDuplicated(group));
    if (duplicates.length === 0) {
      return collections;
    }
  
    const deduplicated: ResourceCollection[] = Object.values(grouped).filter((group) => !isDuplicated(group)).flat();
  
    await Promise.allSettled(
      Object.values(duplicates).map(async (group) => {
        // Sort newest first
        const sorted = group.sort((a, b) =>
          new Date(get(b.patient).meta?.lastUpdated).getTime() -
          new Date(get(a.patient).meta?.lastUpdated).getTime()
        );
  
        const [newest, ...older] = sorted;
        deduplicated.push(newest);
  
        // Silently clean up older duplicates
        await Promise.allSettled(
          older.map(async (duplicate) => {
            const key = getKey(duplicate);
            const patientId = get(duplicate.patient).id;
            try {
              const response = await this.unlinkAndCascadeDeleteDatasetPatient(`Patient/${patientId}`);
              if (!response.ok) {
                throw new Error(await response.text());
              }
              console.info(`Cleaned up duplicate dataset ${key}`);
            } catch (err) {
              // Non-fatal — the duplicate stays until next load
              console.warn(`Failed to clean up duplicate dataset ${key}`, err);
            }
          })
        );
      })
    );
  
    return deduplicated;
  }

  private async syncDataset(category: string, method: string, source: string): Promise<void> {
    let dataset = get(this.userResources)?.[category]?.[method]?.[source];
    if (!dataset) {
      console.warn(`Category ${category}/method ${method}/source ${source} not found`);
      return;
    }
    let { status, collection } = dataset;
    status.set({ state: StateManager.State.LOADING });
    const seedPatient = get(collection.patient);
    // On a first load the dataset holds only its seed Patient, so each page can be shown as it
    // arrives. On a reload, the current data stays up until the new data is all in, rather than
    // shrinking back to the first page.
    const showPagesAsTheyArrive = Object.keys(get(collection.resources)).length <= 1;
    let live: ResourceCollection | undefined;
    let pagesIn = 0;
    const onPage = (page: Resource[]) => {
      pagesIn++;
      const progress = 1 - PAGE_PROGRESS_REMAINING ** pagesIn;
      this.reportSyncProgress(`${category}|${method}|${source}`, progress);
      if (showPagesAsTheyArrive && !live) {
        // Start from the seed Patient so the dataset keeps its tags whatever the first page holds;
        // the copy of it that $everything returns has the same content and is dropped as a duplicate
        live = new ResourceCollection([seedPatient, ...page]);
        // Still LOADING once on screen, so waitForDatasetToLoad and deletes treat it as partial
        status = this.addDatasetToUserResources(live, StateManager.State.LOADING).status;
      } else if (showPagesAsTheyArrive) {
        live!.addResources(page);
        // Pages such as data/manage read collections through userResources, so tell them it changed
        this.userResources.update((categoryMap) => ({ ...categoryMap }));
      }
      // The dataset's own status carries its progress too, for views of a single dataset
      status.set({ state: StateManager.State.LOADING, progress });
    };
    try {
      const resources = await this.fetchDatasetResources(`Patient/${seedPatient.id}`, onPage);
      if (!showPagesAsTheyArrive) {
        const reloaded = new ResourceCollection(resources);
        this.applyPendingAnnotationSaves(`${category}|${method}|${source}`, reloaded);
        status = this.addDatasetToUserResources(reloaded).status;
      }
      status.set({ state: StateManager.State.IDLE });
    } catch (err) {
      // If some pages are already shown, they stay, with the dataset marked as failed
      status.set({ state: StateManager.State.ERROR });
      console.warn(`Couldn't show current data for ${source}`, err);
    } finally {
      // A first load keeps the helpers a save changed (addResources skips duplicates), and a failed
      // reload keeps the old collection, so nothing saved during the sync is left to apply
      this.pendingAnnotationSaves.delete(`${category}|${method}|${source}`);
    }
  }

  // Puts annotations saved during a reload onto the reloaded resources, which may predate them
  private applyPendingAnnotationSaves(datasetKey: string, collection: ResourceCollection) {
    const pending = this.pendingAnnotationSaves.get(datasetKey);
    if (!pending?.size) return;
    for (const rh of collection.flattenResources(get(collection.resources)) as ResourceHelper[]) {
      const key = `${rh.resource.resourceType}/${rh.resource.id}`;
      if (pending.has(key)) {
        applyAnnotationsInPlace(rh, pending.get(key));
      }
    }
  }

  // Records how far along a dataset's sync now is, from 0 to 1
  private reportSyncProgress(datasetKey: string, fraction: number) {
    this.syncFractions.set(datasetKey, fraction);
    this.syncProgress.update((progress) => ({ ...progress, inProgress: this.sumSyncFractions() }));
  }

  private sumSyncFractions(): number {
    let sum = 0;
    this.syncFractions.forEach((fraction) => { sum += fraction; });
    return sum;
  }

  /**
   * Fetches a dataset's resources through its Patient's $everything, leaving out the master
   * patient (which $everything returns too, as it links to the dataset's Patient), then fetches
   * whatever those resources reference that $everything left out (see fetchMissingReferences).
   * onPage, if given, is called with each page's resources as it arrives, and then with each
   * batch of left-out resources.
   */
  async fetchDatasetResources(patientReference: string, onPage?: (resources: Resource[]) => void): Promise<Resource[]> {
    const masterPatientId = get(this.masterPatient).resource.id;
    const withoutMasterPatient = (resources: Resource[]) =>
      resources.filter((resource) => !(resource.resourceType === 'Patient' && resource.id === masterPatientId));
    const options: RequestInit = {
      cache: "no-store",
      headers: {
        "Authorization": `Bearer ${await this.auth.getAccessToken()}`
      }
    };
    // $everything is paged; fetchEverything follows the bundle's next links until all pages are in
    const resources = withoutMasterPatient(await fetchEverything(
      `${INTERMEDIATE_FHIR_SERVER_BASE}/${patientReference}/$everything?_count=1000`,
      options,
      onPage && ((page) => onPage(withoutMasterPatient(page)))
    ));
    const referenced = await this.fetchMissingReferences(resources, options, onPage);
    return [...resources, ...referenced];
  }

  /**
   * Fetches resources referenced in the $everything response that are excluded from it,
   * e.g. the Medications behind most MedicationRequests. They are searched for in batches by
   * type and _id. Unresolved references aren't retried. onPage, if given, is called with each
   * batch found. A search that fails is skipped with a warning, since the dataset is still
   * usable without its content.
   */
  private async fetchMissingReferences(
    resources: Resource[],
    options: RequestInit,
    onPage?: (resources: Resource[]) => void
  ): Promise<Resource[]> {
    const fetched: Resource[] = [];
    const requested = new Set<string>(); // "Type/id"
    for (let round = 0; round < REFERENCE_FETCH_ROUNDS; round++) {
      const searches: Array<{ type: string, url: string }> = [];
      for (const [type, ids] of missingReferenceTargets([...resources, ...fetched], INTERMEDIATE_FHIR_SERVER_BASE)) {
        const toRequest = [...ids].filter((id) => !requested.has(`${type}/${id}`));
        toRequest.forEach((id) => requested.add(`${type}/${id}`));
        for (let i = 0; i < toRequest.length; i += IDS_PER_REFERENCE_SEARCH) {
          const batch = toRequest.slice(i, i + IDS_PER_REFERENCE_SEARCH);
          searches.push({
            type,
            url: `${INTERMEDIATE_FHIR_SERVER_BASE}/${type}?_id=${batch.map(encodeURIComponent).join(',')}&_count=${batch.length}`
          });
        }
      }
      if (searches.length === 0) break;
      await forEachWithConcurrency(searches, REFERENCE_SEARCH_CONCURRENCY, async ({ type, url }) => {
        try {
          // Only the type searched for: a search bundle can also hold e.g. an OperationOutcome
          const found = (await fetchEverything(url, options)).filter((resource) => resource.resourceType === type);
          if (found.length > 0) {
            fetched.push(...found);
            onPage?.(found);
          }
        } catch (err) {
          console.warn(`Couldn't fetch referenced ${type} resources left out of $everything`, err);
        }
      });
    }
    if (fetched.length > 0) {
      console.info(`Fetched ${fetched.length} of ${requested.size} referenced resources left out of $everything`);
    }
    return fetched;
  }

  async fetchDatasetFromPatientReference(patientReference: string): Promise<ResourceCollection> {
    return new ResourceCollection(await this.fetchDatasetResources(patientReference));
  }

  async fetchAuthUserPatient(): Promise<ResourceHelper | undefined> {
    let patient = await fetch(`${INTERMEDIATE_FHIR_SERVER_BASE}/Patient?identifier=${IDENTIFIER_SYSTEM}%7C${get(this.auth.userId)}`, {
        cache: "no-cache",
        headers: {
          "Authorization": `Bearer ${await this.auth.getAccessToken()}`
        }
      })
      .then((response) => response.text())
      .then((data) => JSON.parse(data))
      .then((data) => {
        if (data?.total > 0) {
          return data.entry?.[0].resource;
        }
      })
      .catch((response) => {
        throw new FHIRServiceError('Unable to get current patient', 'fetchAuthUserPatient', response);
      });
    if (patient !== undefined) {
      return this.setMasterPatient(patient);
    }
    return undefined;
  }
  
  async createOrUpdateMasterPatient(patient: Resource): Promise<ResourceHelper> {
    if (get(this.masterPatient) === null) {
      this.setMasterPatient(patient);
    }

    let savedPatient: Patient;
    if (get(this.masterPatient).resource.id) {
      patient.id = get(this.masterPatient).resource.id;
      savedPatient = await this.saveMasterPatientResource(
        'PUT',
        `${INTERMEDIATE_FHIR_SERVER_BASE}/Patient/${patient.id}`,
        patient
      );
    } else {
      if (patient.id) {
        delete patient.id;
      }
      savedPatient = await this.saveMasterPatientResource(
        'POST',
        `${INTERMEDIATE_FHIR_SERVER_BASE}/Patient`,
        patient
      );
    }
    return this.setMasterPatient(savedPatient);
  }

  // Sends the master patient write and reports back precisely what is known about it:
  // - response not ok            -> the write was rejected; it was not applied (FHIRServiceError)
  // - request/response unusable  -> whether it was applied server-side is unknown (MasterPatientWriteUncertainError)
  // - response ok and parsed     -> the write was applied; returns the saved resource
  private async saveMasterPatientResource(method: 'PUT' | 'POST', url: string, patient: Resource): Promise<Patient> {
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/fhir+json',
          'Authorization': `Bearer ${await this.auth.getAccessToken()}`
        },
        body: JSON.stringify(patient)
      });
    } catch (networkError) {
      // The response was never received, so whether the server applied the write is unknown.
      throw new MasterPatientWriteUncertainError(
        'Failed to save patient: no response received',
        'createOrUpdateMasterPatient',
        networkError
      );
    }

    if (!response.ok) {
      // The server explicitly rejected the write: it was not applied.
      const text = await response.text().catch(() => '');
      try {
        console.log(JSON.parse(text));
      } catch (err) {
        console.log(text);
      }
      throw new FHIRServiceError('Failed to save patient', 'createOrUpdateMasterPatient', response);
    }

    // The server confirmed the write was applied; only reading the confirmation can still fail.
    try {
      const text = await response.text();
      return JSON.parse(text);
    } catch (parseError) {
      throw new MasterPatientWriteUncertainError(
        'Patient was saved but the response could not be read',
        'createOrUpdateMasterPatient',
        parseError
      );
    }
  }

  // make a temporary patient to pre-fill demographic forms when one doesn't exist on the server
  // will be updated when demographics are submitted
  generateMasterPatientFromAuth(): Resource {
    const userAuthProfile = get(this.auth.user).profile;
    let patient = constructPatientResource({
      customIdentifiers: [{
        system: IDENTIFIER_SYSTEM,
        value: userAuthProfile.sub
      }],
      first: (userAuthProfile.given_name || userAuthProfile.firstName),
      last: (userAuthProfile.family_name || userAuthProfile.lastName),
      email: userAuthProfile.email,
      gender: userAuthProfile.gender?.toLowerCase(),
      dob: userAuthProfile.birthday
    });
    return patient;
  }

  syncDemographicsToPatient(): void {
    const userDemographics = getDemographicsFromPatient(get(this.masterPatient).resource);
    this.demographics.set(userDemographics);
  }

  // Update master patient with demographics data
  async saveDemographicsToPatient(): Promise<void> {
    try {
      const demographics = get(this.demographics);
      await this.updateMasterPatient(() => {
        let patientFromDemographics = constructPatientResource(
          demographics,
          structuredClone(get(this.masterPatient).resource) as Patient
        );
        delete patientFromDemographics.meta?.tag;
        return patientFromDemographics;
      });
    } catch (err) {
      throw new FHIRServiceError('Failed to save changes', 'saveDemographicsToPatient', err);
    }
  }

  datasetExists(category: string, method: string, source: string): boolean {
    let datasetsInCategoryWithSource = get(this.userResources)?.[category]?.[method]?.[source];
    return datasetsInCategoryWithSource !== undefined;
  }

  getDatasets(category: string, method?: string, source?: string): Array<{ status: StateManager, collection: ResourceCollection}> {
    const userResources = get(this.userResources);
    if (!userResources) return [];
    if (!category) return [];
    const categoryContent = userResources?.[category];
    if (!categoryContent) return [];
    let datasetsWithStatus;
    if (method) {
      const methodContent = categoryContent[method];
      if (!methodContent) return [];
      if (source) {
        const sourceContent = methodContent[source];
        if (!sourceContent) return [];
        datasetsWithStatus = [sourceContent];
      } else {
        datasetsWithStatus = Object.values(methodContent);
      }
    } else {
      datasetsWithStatus = Object.values(categoryContent).map(methodSource => Object.values(methodSource)).flat();
    }
    const sortedDatasetsWithStatus = datasetsWithStatus.sort((a, b) => new Date((get(b.collection.patient))?.meta?.lastUpdated).getTime() - new Date((get(a.collection.patient))?.meta?.lastUpdated).getTime());
    return sortedDatasetsWithStatus as Array<{ status: StateManager, collection: ResourceCollection}>;
  }

  // Each dataset's helpers for the resource with this type and id, with the dataset's key
  private *datasetResourcesById(resourceType: string, id: string) {
    const userResources = get(this.userResources);
    for (const category in userResources) {
      for (const method in userResources[category]) {
        for (const source in userResources[category][method]) {
          const dataset = userResources[category][method][source];
          const resources = dataset.collection.flattenResources(get(dataset.collection.resources)) as ResourceHelper[];
          for (const rh of resources) {
            if (rh.resource.resourceType === resourceType && rh.resource.id === id) {
              yield { datasetKey: `${category}|${method}|${source}`, dataset, rh };
            }
          }
        }
      }
    }
  }

  /**
   * The helper a dataset holds for the resource with this type and id. Annotations are saved
   * through it, since other views (e.g. a summary being built) hold copies that may differ from
   * what is on the server.
   */
  findDatasetResource(resourceType: string, id: string): ResourceHelper | undefined {
    for (const { rh } of this.datasetResourcesById(resourceType, id)) {
      return rh;
    }
    return undefined;
  }

  /**
   * Saves the patient's flag and note on a resource of one of their datasets, given the dataset's
   * own helper for it (see findDatasetResource). Only that resource changes: its meta is updated in
   * place from what the server saved, so nothing is refetched or regrouped (see
   * applyAnnotationsInPlace).
   *
   * The resource is PUT with the new meta. The server keeps tags across a PUT, so removing the flag
   * takes a $meta-delete as well. Throws a FHIRServiceError if the PUT fails, in which case nothing
   * changed. If only the $meta-delete fails, the note is saved and the resource stays flagged, which
   * the resource then shows, and it throws.
   */
  async saveResourceAnnotations(rh: ResourceHelper, annotations: ResourceAnnotations): Promise<void> {
    const resource = rh.original_resource;
    const { resourceType, id } = resource;
    if (!id) {
      throw new FHIRServiceError('This record has not been saved yet', 'saveResourceAnnotations');
    }
    const url = `${INTERMEDIATE_FHIR_SERVER_BASE}/${resourceType}/${encodeURIComponent(id)}`;
    const authorization = `Bearer ${await this.auth.getAccessToken()}`;
    const removingFlag = isFlagged(resource) && !annotations.flagged;
    const updated = withAnnotations(resource, annotations);

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/fhir+json',
          'Prefer': 'return=representation',
          'Authorization': authorization
        },
        body: JSON.stringify(updated)
      });
    } catch (err) {
      throw new FHIRServiceError('Your changes could not be saved', 'saveResourceAnnotations', err);
    }
    if (!response.ok) {
      throw new FHIRServiceError('Your changes could not be saved', 'saveResourceAnnotations', response);
    }
    // The write went through; if its result can't be read, what was sent stands in for it
    const saved: Resource = await response.json().catch(() => undefined) ?? updated;

    if (!removingFlag) {
      this.applySavedAnnotations(rh, saved.meta);
      return;
    }

    try {
      const metaDelete = await fetch(`${url}/$meta-delete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/fhir+json',
          'Authorization': authorization
        },
        body: JSON.stringify({
          resourceType: 'Parameters',
          parameter: [{ name: 'meta', valueMeta: { tag: [{ system: USER_FLAG_SYSTEM, code: USER_FLAG_CODE }] } }]
        })
      });
      if (!metaDelete.ok) {
        throw metaDelete;
      }
    } catch (err) {
      // What the PUT saved, so the resource shows it is still flagged
      this.applySavedAnnotations(rh, saved.meta);
      throw new FHIRServiceError('Your note was saved, but the flag could not be removed', 'saveResourceAnnotations', err);
    }
    // The saved meta without the flag, which the $meta-delete removed
    this.applySavedAnnotations(rh, withAnnotations(saved, { flagged: false, note: getPatientNote(saved) ?? '' }).meta);
  }

  /**
   * Puts saved meta on the helper it was saved through and on any other helper a dataset holds for
   * the same resource (e.g. a reload that finished while the save was in flight). For a dataset
   * still reloading, it is kept to apply to the reloaded data too (see syncDataset).
   */
  private applySavedAnnotations(rh: ResourceHelper, meta: Meta | undefined) {
    const { resourceType, id } = rh.resource;
    applyAnnotationsInPlace(rh, meta);
    for (const { datasetKey, dataset, rh: held } of this.datasetResourcesById(resourceType, id!)) {
      if (held !== rh) {
        applyAnnotationsInPlace(held, meta);
      }
      if (get(dataset.status).state === StateManager.State.LOADING) {
        const pending = this.pendingAnnotationSaves.get(datasetKey) ?? new Map<string, Meta | undefined>();
        pending.set(`${resourceType}/${id}`, meta ? structuredClone(meta) : undefined);
        this.pendingAnnotationSaves.set(datasetKey, pending);
      }
    }
  }

  /**
   * Puts a dataset into userResources under its tags, replacing any dataset already there, with a
   * new status in initialState. The status is set before the dataset appears, so anything
   * watching userResources never sees it in a state it isn't in.
   */
  addDatasetToUserResources(
    collection: ResourceCollection,
    initialState: State = StateManager.State.IDLE
  ): {status: StateManager; collection: ResourceCollection;} {
    let patient = get(collection.patient);
    if (!patient) {
      throw new FHIRServiceError('No patient resource found in resource collection', 'addDatasetToUserResources');
    }
    const { category, method, source } = collection.getTags();
    if (!category) {
      throw new FHIRServiceError('Could not determine dataset category', 'addDatasetToUserResources');
    }
    if (!method) {
      throw new FHIRServiceError('Could not determine dataset method', 'addDatasetToUserResources');
    }
    if (!source) {
      throw new FHIRServiceError('Could not determine dataset source', 'addDatasetToUserResources');
    }

    let sm = new StateManager();
    if (initialState !== StateManager.State.IDLE) {
      sm.set({ state: initialState });
    }

    this.userResources.update((categoryMap) => {
      const categoryMapCopy = {
        ...categoryMap
      };
      if (!category || !method || !source) {
        return categoryMapCopy;
      }
      // Safe when adding new categories, methods and sources
      categoryMapCopy[category] = {
        ...categoryMapCopy[category],
        [method]: {
          ...categoryMapCopy[category]?.[method],
          [source]: {
            status: sm,
            collection,
          }
        }
      };
      return categoryMapCopy;
    });
    return { status: sm, collection };
  }

  removeDatasetFromUserResources(category: string, method: string, source: string): void {
    this.userResources.update((categoryMap) => {
      const categoryMapCopy = { ...categoryMap };
      if (!category || !method || !source) {
        return categoryMapCopy;
      }
      if (categoryMapCopy[category]?.[method]?.[source]) {
        delete categoryMapCopy[category][method][source];
        if (Object.keys(categoryMapCopy[category][method]).length === 0) {
          delete categoryMapCopy[category][method];
        }
        if (Object.keys(categoryMapCopy[category]).length === 0) {
          delete categoryMapCopy[category];
        }
      }
      return categoryMapCopy;
    });
  }

  async createDatasetOnServer(entries: NormalizedBundleEntry[]): Promise<string> {
    let transactionResponse = await uploadBundleEntries(entries, await this.auth.getAccessToken());
    if (transactionResponse.resourceType === "OperationOutcome") {
      throw new FHIRServiceError('Failed to upload dataset', 'createDatasetOnServer', transactionResponse.issue);
    }
    let patientReference = await getPatientReferenceFromTransactionResponse(transactionResponse);
    return patientReference;
  }

  addLinkToMasterPatient(patientReference: string): Patient {
    let masterPatient = structuredClone(get(this.masterPatient).resource);
    if (!masterPatient.link) {
      masterPatient.link = [];
    }
    masterPatient.link.push({ other: { reference: patientReference }, type: "seealso" });
    return masterPatient;
  }

  // Serializes read-modify-write updates to the master patient. Without this, concurrent
  // updates each clone the same in-memory patient and the last PUT wins, which can restore a
  // link another caller just removed right before it cascade-deletes the linked dataset.
  private updateMasterPatient(buildPatient: () => Resource): Promise<ResourceHelper> {
    const write = this.masterPatientWriteQueue.then(() => this.createOrUpdateMasterPatient(buildPatient()));
    this.masterPatientWriteQueue = write.catch(() => undefined);
    return write;
  }

  private async removeLinkFromMasterPatient(patientReference: string): Promise<void> {
    await this.updateMasterPatient(() => {
      const masterPatient = structuredClone(get(this.masterPatient).resource);
      masterPatient.link = (masterPatient.link ?? []).filter(
        (link) => link.other.reference !== patientReference
      );
      if (masterPatient.link.length === 0) {
        delete masterPatient.link;
      }
      return masterPatient;
    });
  }

  // _cascade=delete also deletes every resource that references the deleted patient, including
  // the master patient if it still links to it (and with it, the user's access to all datasets).
  // Refuse unless the server confirms nothing links to the patient anymore.
  private async assertNoPatientLinksTo(patientReference: string): Promise<void> {
    const response = await fetch(
      `${INTERMEDIATE_FHIR_SERVER_BASE}/Patient?link=${encodeURIComponent(patientReference)}&_summary=count`,
      {
        cache: 'no-store',
        headers: { "Authorization": `Bearer ${await this.auth.getAccessToken()}` }
      }
    );
    const result = response.ok ? await response.json().catch(() => undefined) : undefined;
    if (result?.total !== 0) {
      throw new FHIRServiceError(
        `Refusing to delete ${patientReference}: could not confirm that no patient still links to it`,
        'assertNoPatientLinksTo',
        result ?? response
      );
    }
  }

  // The only path that should ever cascade-delete a dataset patient
  private async unlinkAndCascadeDeleteDatasetPatient(patientReference: string): Promise<Response> {
    await this.removeLinkFromMasterPatient(patientReference);
    await this.assertNoPatientLinksTo(patientReference);
    return fetch(`${INTERMEDIATE_FHIR_SERVER_BASE}/${patientReference}?_cascade=delete`, {
      method: 'DELETE',
      headers: {
        "Authorization": `Bearer ${await this.auth.getAccessToken()}`
      }
    });
  }

  async deleteDatasetFromServer(category: string, method: string, source: string): Promise<void> {
    let dataset = get(this.userResources)?.[category]?.[method]?.[source];
    if (!dataset) {
      return;
    }
    if (get(dataset.status).state === StateManager.State.LOADING) {
      throw new FHIRServiceError('Cannot delete a dataset that is currently loading', 'deleteDatasetFromServer');
    }

    let collection = dataset.collection;
    const datasetPatientId = get(collection.patient).id;
    const masterPatientLinks = get(this.masterPatient).resource.link;
    if (!masterPatientLinks) {
      throw new FHIRServiceError('Patient has no linked datasets.', 'deleteDatasetFromServer');
    }
    const datasetPatientReference = `Patient/${datasetPatientId}`;
    if (!masterPatientLinks.some((link) => link.other.reference === datasetPatientReference)) {
      throw new FHIRServiceError('Dataset does not exist in patient records.', 'deleteDatasetFromServer');
    }

    let deleteResult: Response;
    try {
      deleteResult = await this.unlinkAndCascadeDeleteDatasetPatient(datasetPatientReference);
    } catch (err) {
      throw new FHIRServiceError(
        'Failed to delete dataset from patient record',
        'deleteDatasetFromServer',
        err
      );
    }

    if (!deleteResult.ok) {
      throw new FHIRServiceError(`Failed to delete dataset: ${await deleteResult.text()}`, 'deleteDatasetFromServer', deleteResult);
    }
  }

  async deleteDataset(category: string, method: string, source: string) {
    try {
      await this.deleteDatasetFromServer(category, method, source);
      this.removeDatasetFromUserResources(category, method, source);
    } catch (err) {
      throw new FHIRServiceError(`Failed to delete ${source} dataset`, 'deleteDataset', err);
    }
  }

  // Resolves on the next change to any of the given stores
  private nextChange(...stores: Array<{ subscribe: Function }>): Promise<void> {
    return new Promise((resolve) => {
      let ready = false;
      const unsubscribers: Array<() => void> = stores.map((store) =>
        store.subscribe(() => {
          if (ready) {
            unsubscribers.forEach((unsubscribe) => unsubscribe());
            resolve();
          }
        })
      );
      ready = true;
    });
  }

  /**
   * Gets a dataset once the user's data has finished loading in. Datasets are first seeded with
   * only their Patient and then replaced (with a new status) by the fully loaded dataset, so
   * anything reading a dataset's resources straight away may see a partial one.
   */
  private async waitForDatasetToLoad(category: string, method: string, source: string) {
    while (get(this.loading)) {
      await this.nextChange(this.loading);
    }
    for (;;) {
      const dataset = get(this.userResources)?.[category]?.[method]?.[source];
      if (!dataset || get(dataset.status).state !== StateManager.State.LOADING) {
        return dataset;
      }
      await this.nextChange(this.userResources, dataset.status);
    }
  }

  /**
   * First stage of an import: normalizes the imported resources and runs any server-side
   * extraction. Nothing is uploaded, so the result can be shown to the user for confirmation
   * and then passed to addOrReplaceDataset.
   */
  async prepareImport(dataset: ResourceRetrieveEvent): Promise<PreparedImport> {
    // Existing data may still be loading in; start waiting on it while the rest of the import is prepared
    const existingDatasetPromise = this.waitForDatasetToLoad(dataset.category, dataset.method, dataset.source);

    let entries: NormalizedIdEntry[] = prepareImportedResources(dataset, get(this.masterPatient).resource);
    let resources: Resource[] = entriesToResources(entries);

    if (resources.some((resource) => resource.resourceType === "QuestionnaireResponse")) {
      // Before adding the dataset, try running $extract on each QuestionnaireResponse (which isn't in
      // the FHIR server yet) and fold the extracted resources into the bundle.
      let extractedResources = await this.extractResourcesFromQuestionnaireResponses(resources, dataset.source);
      if (extractedResources) {
        resources = [...resources, ...extractedResources];
      }
    }

    // Leave out resources that can't be retrieved with the dataset (e.g. only referenced by a Composition
    // that was not imported), so the import, diff, and upload all describe what the dataset will contain
    resources = entriesToResources(pruneUnlinkedEntries(reconcileResourcesWithOriginalEntries(entries, resources)));

    // The old dataset is deleted once the new one is uploaded, so resources missing from the import are removed
    const existingDataset = await existingDatasetPromise;
    // A dataset that failed to load holds only its seed or the pages that arrived before the
    // failure, which would make the resources it is missing look new
    const existingState = !existingDataset ? 'none'
      : get(existingDataset.status).state === StateManager.State.ERROR ? 'failed'
      : 'loaded';
    const diff = existingDataset && existingState === 'loaded'
      ? diffDataset(resources, existingDataset.collection.getFHIRResources(), matchBySourceIdentifier(dataset.source))
      : undefined;
    // The patient's flags and notes on the resources being replaced carry over to their replacements,
    // which are the objects in resources, so they are uploaded with them
    for (const { incoming, existing } of [...(diff?.updated ?? []), ...(diff?.unchanged ?? [])]) {
      copyAnnotations(existing, incoming);
    }
    return { dataset, entries, resources, existingDataset: existingState, diff };
  }

  /**
   * Second stage of an import: finalizes and uploads the dataset. If the import was not already
   * prepared (and confirmed) by the caller via prepareImport, it is prepared here.
   */
  async addOrReplaceDataset(dataset: ResourceRetrieveEvent, prepared?: PreparedImport) {
    const { entries: normalizedImportEntries, resources } = prepared ?? await this.prepareImport(dataset);

    // Re-normalize the (possibly user-reviewed) dataset and pass along as fresh ResourceRetrieveEvent
    let renormalizedConfirmedImportEntries = prepareImportedResources({
      category: dataset.category,
      method: dataset.method,
      source: dataset.source,
      sourceName: dataset.sourceName,
      resources: reconcileResourcesWithOriginalEntries(normalizedImportEntries, resources) as BundleEntry[],
    }, get(this.masterPatient).resource);

    // Finish pre-upload normalization (add consistent fullUrls and use them to update all references)
    const finalEntries = finalizeForUpload(renormalizedConfirmedImportEntries);

    let newDataset;
    let status;
    let existingDataset = get(this.userResources)?.[dataset.category]?.[dataset.method]?.[dataset.source];
    if (!existingDataset) {
      let patient = resources.find((resource) => resource.resourceType === "Patient");
      let seedCollection = new ResourceCollection(patient);
      newDataset = this.addDatasetToUserResources(seedCollection);
      status = newDataset.status;
    } else {
      status = existingDataset.status;
    }
    status.set({ state: StateManager.State.LOADING });

    let patientReference: string;
    try {

      patientReference = await this.createDatasetOnServer(finalEntries);
    } catch(error) {
      status.set({ state: StateManager.State.ERROR });
      throw new FHIRServiceError(`Failed to upload ${dataset.source} dataset`, 'addOrReplaceDataset', error);
    }

    try {
      await this.updateMasterPatient(() => this.addLinkToMasterPatient(patientReference));
    } catch(error) {
      // Rollback create
      status.set({ state: StateManager.State.ERROR });
      if (!existingDataset) {
        this.removeDatasetFromUserResources(dataset.category, dataset.method, dataset.source);
      }

      // The link-add write above may have actually reached the server even though it
      // errored client-side (a proxy/gateway hop between us and the FHIR server can drop
      // or mangle a response after the write already committed). If it did, the master
      // patient now references patientReference, and cascade-deleting patientReference
      // would also delete the master patient. Defensively strip the link before deleting,
      // regardless of which failure we saw — it's a cheap, idempotent no-op when the link
      // was never added.
      let rollback: Response;
      try {
        rollback = await this.unlinkAndCascadeDeleteDatasetPatient(patientReference);
      } catch (cleanupError) {
        console.warn(
          `Could not confirm master patient link state for ${patientReference}; aborting rollback delete to avoid risking the master patient`,
          cleanupError
        );
        throw new FHIRServiceError('Failed to link dataset to your account', 'addOrReplaceDataset', error);
      }
      if (!rollback.ok) {
        console.warn(`Rollback failed for ${dataset.source} — will be cleaned up on next load`);
      }
      throw new FHIRServiceError('Failed to link dataset to your account', 'addOrReplaceDataset', error);
    }

    // Delete the replaced dataset by reference: deleteDatasetFromServer would refuse it, since it
    // shares the status that is LOADING for this replacement.
    try {
      if (existingDataset) {
        const oldPatientReference = `Patient/${get(existingDataset.collection.patient).id}`;
        if (oldPatientReference !== patientReference) {
          const deleteResult = await this.unlinkAndCascadeDeleteDatasetPatient(oldPatientReference);
          if (!deleteResult.ok) {
            throw new Error(await deleteResult.text());
          }
        }
      }
    } catch(error) {
      console.warn('Failed to delete old dataset, will be cleaned up on next load', error);
    }

    // Finalize the add - dataset is on server, bring it to the client
    newDataset = await this.fetchDatasetFromPatientReference(patientReference);
    this.addDatasetToUserResources(newDataset);
    // Saves to the replaced dataset's resources while this ran have nothing left to apply to
    this.pendingAnnotationSaves.delete(`${dataset.category}|${dataset.method}|${dataset.source}`);
    status.set({ state: StateManager.State.IDLE });
  }
  
  async extractResourcesFromQuestionnaireResponses(questionnaireResponses: Resource[], source?: string): Promise<Resource[] | undefined> {
    try {
      const accessToken = await this.auth.getAccessToken();
      if (!accessToken) {
        return undefined;
      }
      let extractedResources = (await Promise.all(
          questionnaireResponses.map(async (qr) => {
            const extracted = await extractResourcesFromQuestionnaireResponse(qr, accessToken);
            return source ? stampExtractedResources(source, qr, extracted) : extracted;
          })
      )).flat();
      return extractedResources;
    } catch (error) {
        console.error(error);
    }
  }
}

export default FHIRDataService;
