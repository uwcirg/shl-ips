import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { writable, derived, readable } from 'svelte/store';
import { fakeAuth } from '$lib/test/mocks';
import FHIRDataService from '$lib/utils/FHIRDataService';
import { ResourceCollection } from '$lib/utils/ResourceCollection';
import { buildResourceInput, createCategorizedStore } from '$lib/stores/categorizedResources';
import { createFilterStore } from '$lib/stores/resourceFilters';
import { buildColorMap } from '$lib/utils/colors';
import { getFriendlySourceNames, getSourceLabels } from '$lib/utils/resourceCollectionUtils';
import { METHODS, CATEGORIES } from '$lib/config/tags';
import ManagePage from '../../routes/(common)/(app)/data/manage/+page.svelte';

// vi.mock factories are hoisted above this file's own top-level const declarations, so these
// must come from vi.hoisted() rather than plain consts (same TDZ issue documented in the
// other test files this session).
const {
  CATEGORY_SYSTEM,
  METHOD_SYSTEM,
  SOURCE_NAME_SYSTEM,
  PLACEHOLDER_SYSTEM,
  IDENTIFIER_SYSTEM,
  BASE
} = vi.hoisted(() => ({
  CATEGORY_SYSTEM: 'http://test.example.com/category',
  METHOD_SYSTEM: 'http://test.example.com/method',
  SOURCE_NAME_SYSTEM: 'http://test.example.com/source-name',
  PLACEHOLDER_SYSTEM: 'http://test.example.com/placeholder',
  IDENTIFIER_SYSTEM: 'http://keycloak.example.com',
  BASE: 'https://fhir.example.com'
}));

vi.mock('$lib/config/config', async (importOriginal) => {
  // The real display names, which source labels are built from
  const { DATA_CATEGORY_NAMES, METHOD_NAMES } = await importOriginal<typeof import('$lib/config/config')>();
  return {
    CATEGORY_SYSTEM,
    METHOD_SYSTEM,
    SOURCE_NAME_SYSTEM,
    PLACEHOLDER_SYSTEM,
    IDENTIFIER_SYSTEM,
    INTERMEDIATE_FHIR_SERVER_BASE: BASE,
    DATA_CATEGORY_NAMES,
    METHOD_NAMES
  };
});

// Empty sections neutralizes the "My Imports" tab's own dependency chain (INSTANCE_CONFIG
// sections, $app/stores, DataCategoryViewManage) regardless of whether sveltestrap's TabPane
// mounts inactive tab content eagerly or lazily — this test only exercises the default,
// active "My Health Data" tab.
vi.mock('$lib/config/instance_config', () => ({
  INSTANCE_CONFIG: { title: 'Test App', imgPath: '/img', pages: { data: { sections: [] } } }
}));

vi.mock('$app/navigation', () => ({
  goto: vi.fn(),
  invalidateAll: vi.fn()
}));

vi.mock('$app/stores', () => ({
  page: readable({ url: new URL('http://localhost/data/manage'), params: {}, route: { id: null } })
}));

function buildPatient(
  { id = 'patient-1', method = METHODS.PROVIDER_HEALTH_RECORD_SOF, source = 'test-clinic' } = {}
) {
  return {
    resourceType: 'Patient',
    id,
    meta: {
      source,
      // Tagged as a placeholder so it's excluded from the categorized resource list (the
      // same filter data/manage/+layout.svelte applies) — this test isn't verifying the
      // Patient resource-template's own rendering, only that the dataset shows up.
      tag: [
        { system: CATEGORY_SYSTEM, code: CATEGORIES.PROVIDER_HEALTH_RECORD },
        { system: METHOD_SYSTEM, code: method },
        { system: SOURCE_NAME_SYSTEM, code: 'Test Clinic' },
        { system: PLACEHOLDER_SYSTEM, code: 'placeholder-patient' }
      ]
    }
  };
}

function buildOrganization() {
  return {
    resourceType: 'Organization',
    id: 'org-1',
    name: 'Utility Org Name'
  };
}

function buildObservation({ id = 'obs-1', text = 'Test Observation', value = 'Recognizable test value' } = {}) {
  return {
    resourceType: 'Observation',
    id,
    status: 'final',
    code: { text },
    valueString: value,
    subject: {}
  };
}

// Mirrors what the real (app) layout and data/manage layout compute and hand down via
// context — colorMap in $lib/routes/(common)/(app)/+layout.svelte, categorizedStore in
// data/manage/+layout.svelte — since this test renders the page directly rather than through
// SvelteKit's router.
function buildManageContext(fhirDataService: FHIRDataService, mode = 'normal') {
  const collectionInfo = fhirDataService.getAllResourceCollections().map((c) => c.getTags());
  const sourceLabels = writable(getSourceLabels(collectionInfo));
  const friendlySourceNames = getFriendlySourceNames(collectionInfo);
  const colorMap = writable(buildColorMap(friendlySourceNames));

  const allResourceCollections = derived<typeof fhirDataService.userResources, ResourceCollection[]>(
    fhirDataService.userResources,
    () => fhirDataService.getAllResourceCollections()
  );
  const categorizerInput = derived(
    [allResourceCollections, sourceLabels],
    ([$allResourceCollections, $sourceLabels]) => buildResourceInput($allResourceCollections ?? [], $sourceLabels)
  );
  const categorizedStore = createCategorizedStore(categorizerInput);

  return new Map<string, unknown>([
    ['fhirDataService', fhirDataService],
    ['colorMap', colorMap],
    ['sourceLabels', sourceLabels],
    ['categorizedStore', categorizedStore],
    ['resourceFilters', createFilterStore()],
    ['mode', writable(mode)]
  ]);
}

// The source pills live in the filter panel, which starts collapsed behind the Filters button
async function openFilters() {
  await fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
}

describe('/data/manage page', () => {
  it('shows the loaded source and its data once a dataset is in the FHIRDataService store', async () => {
    const fhirDataService = new FHIRDataService(fakeAuth());
    const collection = new ResourceCollection([buildPatient(), buildObservation()] as any);
    fhirDataService.addDatasetToUserResources(collection);

    render(ManagePage, { context: buildManageContext(fhirDataService) });

    // SourceSummary: the dataset's source shows up as a pill in the filter panel.
    await openFilters();
    expect(screen.getByText('Test Clinic')).toBeInTheDocument();
    // DataSummary: the loaded Observation itself rendered through its real resource template.
    expect(screen.getByText('Test Observation')).toBeInTheDocument();
    expect(screen.getByText(/Recognizable test value/)).toBeInTheDocument();
  });

  it('does not list utility resources on their own in normal mode', () => {
    const fhirDataService = new FHIRDataService(fakeAuth());
    const collection = new ResourceCollection([buildPatient(), buildObservation(), buildOrganization()] as any);
    fhirDataService.addDatasetToUserResources(collection);

    render(ManagePage, { context: buildManageContext(fhirDataService) });

    expect(screen.getByText('Test Observation')).toBeInTheDocument();
    expect(screen.queryByText('Utility Org Name')).not.toBeInTheDocument();
    // its category isn't listed either, since nothing in it is shown
    expect(screen.queryByText('Organizations')).not.toBeInTheDocument();
  });

  it('lists utility resources in advanced mode', () => {
    const fhirDataService = new FHIRDataService(fakeAuth());
    const collection = new ResourceCollection([buildPatient(), buildObservation(), buildOrganization()] as any);
    fhirDataService.addDatasetToUserResources(collection);

    render(ManagePage, { context: buildManageContext(fhirDataService, 'advanced') });

    expect(screen.getByText('Test Observation')).toBeInTheDocument();
    expect(screen.getByText('Utility Org Name')).toBeInTheDocument();
  });

  it('shows no source pills when the store is empty', () => {
    const fhirDataService = new FHIRDataService(fakeAuth());

    render(ManagePage, { context: buildManageContext(fhirDataService) });

    expect(screen.queryByText('Test Clinic')).not.toBeInTheDocument();
  });

  it('narrows the displayed data by search text and restores it when cleared', async () => {
    const fhirDataService = new FHIRDataService(fakeAuth());
    fhirDataService.addDatasetToUserResources(new ResourceCollection([buildPatient(), buildObservation()] as any));
    render(ManagePage, { context: buildManageContext(fhirDataService) });

    const search = screen.getByLabelText('Search your health data');
    await fireEvent.input(search, { target: { value: 'no such thing' } });
    // Typing is debounced, so the list narrows once the user pauses
    await waitFor(() => expect(screen.queryByText('Test Observation')).not.toBeInTheDocument());
    expect(screen.getByText('No data matches the current filters.')).toBeInTheDocument();

    await fireEvent.click(screen.getByText('Clear filters'));
    expect(screen.getByText('Test Observation')).toBeInTheDocument();
  });

  it('filters by source when a source pill is selected', async () => {
    const fhirDataService = new FHIRDataService(fakeAuth());
    fhirDataService.addDatasetToUserResources(new ResourceCollection([buildPatient(), buildObservation()] as any));
    render(ManagePage, { context: buildManageContext(fhirDataService) });

    await openFilters();
    const pill = screen.getByText('Test Clinic').closest('button')!;
    expect(pill).toHaveAttribute('aria-pressed', 'false');
    await fireEvent.click(pill);
    expect(pill).toHaveAttribute('aria-pressed', 'true');
    // The selected source still has data, so it stays visible
    expect(screen.getByText('Test Observation')).toBeInTheDocument();
  });

  it('tells apart two sources with the same name, and filters to just one of them', async () => {
    const fhirDataService = new FHIRDataService(fakeAuth());
    fhirDataService.addDatasetToUserResources(
      new ResourceCollection([
        buildPatient(),
        buildObservation({ id: 'obs-portal', text: 'Portal Observation', value: 'From the portal' })
      ] as any)
    );
    fhirDataService.addDatasetToUserResources(
      new ResourceCollection([
        buildPatient({ id: 'patient-2', method: METHODS.PROVIDER_HEALTH_RECORD_FILE, source: 'clinic-export.json' }),
        buildObservation({ id: 'obs-file', text: 'File Observation', value: 'From the file' })
      ] as any)
    );
    render(ManagePage, { context: buildManageContext(fhirDataService) });

    await openFilters();
    expect(screen.queryByText('Test Clinic')).not.toBeInTheDocument();
    const filePill = screen.getByText('Test Clinic (File Upload)').closest('button')!;
    expect(screen.getByText('Test Clinic (Sandbox EHR)')).toBeInTheDocument();

    await fireEvent.click(filePill);
    expect(screen.getByText('File Observation')).toBeInTheDocument();
    expect(screen.queryByText('Portal Observation')).not.toBeInTheDocument();
  });
});
