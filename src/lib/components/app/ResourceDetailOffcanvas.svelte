<script context="module" lang="ts">
  import type { ResourceAnnotations } from '$lib/utils/resourceAnnotations';

  // Changes to a resource's flag and note that weren't saved or cancelled (the panel was closed
  // some other way), by tempId, to restore when it is opened again. `base` is what the resource had
  // when the changes were made: if that has changed since, the draft is stale and dropped.
  const drafts = new Map<string, { base: ResourceAnnotations; draft: ResourceAnnotations }>();
  let instances = 0;
</script>

<script lang="ts">
  /***
  The panel for one resource: its template, every readable detail (see ResourceDetails), and the
  patient's flag and note on it. With onSave, the flag and note can be changed; without it they are
  only shown. In advanced mode (or with showJson) the resource's JSON is shown last.

    <ResourceDetailOffcanvas bind:this={details} onSave={(rh, annotations) => service.saveResourceAnnotations(rh, annotations)} />
    details.open(rh, entries);
  ***/
  import { getContext, onDestroy } from 'svelte';
  import { readable, type Readable } from 'svelte/store';
  import {
    Alert,
    Button,
    ButtonGroup,
    FormGroup,
    FormText,
    Icon,
    Input,
    Label,
    Offcanvas,
    Spinner
  } from '@sveltestrap/sveltestrap';
  import type { BundleEntry } from 'fhir/r4';
  import type { ResourceHelper } from '$lib/utils/ResourceHelper';
  import { FHIRServiceError } from '$lib/utils/FHIRDataService';
  import { PATIENT_NOTE_MAX_LENGTH } from '$lib/config/annotations';
  import { annotationsVersion, canFlag, getAnnotations, normalizeNote } from '$lib/utils/resourceAnnotations';
  import { defaultResourceConfig, getResourceRenderInfo } from '$lib/stores/categorizedResources';
  import { download } from '$lib/utils/util';
  import ResourceDisplay from '$lib/components/app/ResourceDisplay.svelte';
  import ResourceDetails from '$lib/components/resource-templates/ResourceDetails.svelte';

  // Saves the flag and note on the resource; throws if they couldn't be saved. Without it, the flag
  // and note are shown but can't be changed.
  export let onSave: ((rh: ResourceHelper, annotations: ResourceAnnotations) => Promise<void>) | undefined = undefined;
  // Whether to show the resource's JSON; by default, in advanced mode only
  export let showJson: boolean | undefined = undefined;

  const mode = getContext<Readable<string> | undefined>('mode') ?? readable('');
  const id = `resource-detail-${++instances}`;

  let isOpen = false;
  let rh: ResourceHelper | undefined;
  let entries: BundleEntry[] = [];

  // The form, and what the resource had when it was opened or last saved
  let initial: ResourceAnnotations = { flagged: false, note: '' };
  let flagged = false;
  let note = '';
  let saving = false;
  let error: string | undefined;

  /**
   * Opens the panel on a resource. entries are the resources its references are looked up in, as
   * for its template.
   */
  export function open(target: ResourceHelper, targetEntries: BundleEntry[] = []) {
    rh = target;
    entries = targetEntries;
    initial = getAnnotations(target.resource);
    const kept = drafts.get(target.tempId);
    const draft = kept && sameAnnotations(kept.base, initial) ? kept.draft : initial;
    if (kept && draft === initial) drafts.delete(target.tempId);
    flagged = draft.flagged;
    note = draft.note;
    error = undefined;
    saving = false;
    isOpen = true;
  }

  const sameAnnotations = (a: ResourceAnnotations, b: ResourceAnnotations) =>
    a.flagged === b.flagged && normalizeNote(a.note) === normalizeNote(b.note);

  $: changed = !!rh && !sameAnnotations({ flagged, note }, initial);
  $: jsonShown = showJson ?? $mode === 'advanced';
  // Read again after a save, which changes the resource's meta in place
  $: json = rh && jsonShown ? ($annotationsVersion, JSON.stringify(rh.resource, null, 2)) : '';
  $: renderInfo = rh ? getResourceRenderInfo(rh.resource, defaultResourceConfig) : undefined;
  $: title = rh ? rh.resource.resourceType.replace(/([a-z\d])([A-Z])/g, '$1 $2') : '';
  // What the resource has now, for showing without onSave
  $: shown = rh ? ($annotationsVersion, getAnnotations(rh.resource)) : initial;

  // Close or Cancel: drops any changes
  function close() {
    if (rh) drafts.delete(rh.tempId);
    isOpen = false;
  }

  // Closed some other way (the close button in the header, the backdrop, Escape): changes are kept
  // for the next time this resource is opened
  function dismiss() {
    if (rh && changed) {
      drafts.set(rh.tempId, { base: initial, draft: { flagged, note } });
    } else if (rh) {
      drafts.delete(rh.tempId);
    }
    isOpen = false;
  }

  // A list can be rebuilt under an open panel (e.g. when a reload of its dataset finishes): keep
  // what was typed, as when it is dismissed
  onDestroy(() => {
    if (isOpen) dismiss();
  });

  async function save() {
    if (!rh || !onSave || !changed || saving) return;
    const target = rh;
    const annotations = { flagged: flagged && canFlag(target.resource), note: normalizeNote(note) };
    saving = true;
    error = undefined;
    try {
      await onSave(target, annotations);
      drafts.delete(target.tempId);
      if (rh === target) {
        initial = getAnnotations(target.resource);
        isOpen = false;
      }
    } catch (err) {
      console.warn('Saving the flag and note failed', err);
      if (rh === target) {
        // What the resource has now: a save can partly succeed (see saveResourceAnnotations)
        initial = getAnnotations(target.resource);
        error = err instanceof FHIRServiceError ? err.message : 'Your changes could not be saved';
      } else {
        drafts.set(target.tempId, { base: getAnnotations(target.resource), draft: annotations });
      }
    } finally {
      if (rh === target) saving = false;
    }
  }
</script>

<Offcanvas
  {isOpen}
  toggle={dismiss}
  scroll={false}
  header={title}
  placement="end"
  class="resource-json-offcanvas"
  style="display: flex; overflow-y: hidden; height: 100dvh; width: min(40rem, 100dvw);"
>
  {#if rh}
    <!-- The app doesn't scroll offcanvas bodies (_common_styles.scss), so the content scrolls
         between the top of the panel and the buttons -->
    <div class="d-flex flex-column h-100">
      <div class="flex-grow-1 overflow-auto">
        <div class="border rounded p-3 mb-3">
          <ResourceDisplay resource={rh.resource} {renderInfo} {entries} />
        </div>

        <h3 class="h6">Details</h3>
        <ResourceDetails resource={rh.resource} {entries} />

        {#if onSave}
          <form class="mt-4" on:submit|preventDefault={save}>
            <h3 class="h6">Your notes on this record</h3>
            {#if canFlag(rh.resource)}
              <FormGroup>
                <Input
                  type="switch"
                  id="{id}-flag"
                  label="This record is incorrect or not relevant"
                  bind:checked={flagged}
                  disabled={saving}
                />
                <FormText>
                  Flagged records aren't used by the health assistant, and aren't selected when you
                  create a new summary.
                </FormText>
              </FormGroup>
            {/if}
            <FormGroup>
              <Label for="{id}-note">Note for your care team</Label>
              <Input
                type="textarea"
                id="{id}-note"
                rows={4}
                maxlength={PATIENT_NOTE_MAX_LENGTH}
                bind:value={note}
                disabled={saving}
              />
              <FormText class="d-flex justify-content-between gap-2">
                <span>Shared with this record in the summaries you create.</span>
                <span class="text-nowrap" aria-live="polite">{note.length} / {PATIENT_NOTE_MAX_LENGTH}</span>
              </FormText>
            </FormGroup>
          </form>
        {:else if shown.flagged || shown.note}
          <h3 class="h6 mt-4">Patient notes on this record</h3>
          {#if shown.flagged}
            <p class="text-body-secondary mb-2">
              <Icon name="flag-fill" /> Marked incorrect or not relevant
            </p>
          {/if}
          {#if shown.note}
            <p class="mb-2" style="white-space: pre-line;">{shown.note}</p>
          {/if}
        {/if}

        {#if jsonShown}
          <h3 class="h6 mt-4">JSON</h3>
          <div class="code-container mb-2">
            <pre class="code mb-0"><code>{json}</code></pre>
          </div>
          <ButtonGroup>
            <Button size="sm" color="primary" on:click={() => navigator.clipboard.writeText(json)}>
              <Icon name="clipboard" /> Copy
            </Button>
            <Button size="sm" outline color="secondary" on:click={() => download(`${rh?.resource.resourceType}.json`, json)}>
              <Icon name="download" /> Download
            </Button>
          </ButtonGroup>
        {/if}
      </div>

      <div class="flex-shrink-0 border-top pt-3 mt-3">
        {#if error}
          <Alert color="danger" class="mb-3">{error}</Alert>
        {/if}
        <div class="d-flex justify-content-between gap-2">
          <Button color="secondary" outline on:click={close} disabled={saving}>{changed ? 'Cancel' : 'Close'}</Button>
          {#if onSave}
            <Button color="primary" on:click={save} disabled={!changed || saving}>
              {#if saving}<Spinner size="sm" /> Saving{:else}Save{/if}
            </Button>
          {/if}
        </div>
      </div>
    </div>
  {/if}
</Offcanvas>

<style>
  /* Bootstrap stacks offcanvases below modals, but this one can be opened from inside one (e.g. the
     import confirmation), so put it and its backdrop above them */
  :global(.offcanvas.resource-json-offcanvas) {
    z-index: 1060;
  }
  :global(body:has(.offcanvas.resource-json-offcanvas.show) .offcanvas-backdrop) {
    z-index: 1059;
  }
</style>
