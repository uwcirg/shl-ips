<script lang="ts">
  import { Button, Col, Input, ListGroup, ListGroupItem, Row, Spinner } from '@sveltestrap/sveltestrap';
  import type { CodingMode, IOResponse } from '../../types.js';
  import {
    getAutocoderClient,
    isNotCoded,
    notCoded,
    withoutNotCoded,
    type AutocoderClient
  } from '../../autocoder/client.js';
  import '../odh-layout.css';

  // Experimental job coder: the user describes the job in their own words, one autocoder request
  // codes the text as both occupation and industry, and they pick from each list of suggestions
  // (the top one is picked to start with). Same props as JobFieldsCoder.

  export let occupation: IOResponse | undefined;
  export let industry: IOResponse | undefined;
  /** Prefix for the inputs' element ids */
  export let idPrefix: string;
  /** Picks the default label's tense */
  export let tense: 'current' | 'past' = 'current';
  export let labels: { description?: string } = {};
  /** Defaults to the client from context (see setAutocoderClient) */
  export let client: AutocoderClient = getAutocoderClient();

  const MODES: CodingMode[] = ['Occupation', 'Industry'];

  let text = '';
  let codedText = '';
  let processing = false;
  let fetchError = '';
  let suggestions: Record<CodingMode, IOResponse[]> | undefined = undefined;

  $: label =
    labels.description ??
    (tense === 'current' ? 'Describe your job and where you work:' : 'Describe the job and where you worked:');

  function choose(mode: CodingMode, value: IOResponse) {
    if (mode === 'Occupation') {
      occupation = value;
    } else {
      industry = value;
    }
  }

  async function code() {
    const query = text.trim();
    if (!query || query === codedText || processing) {
      return;
    }
    processing = true;
    fetchError = '';
    try {
      const content = await client.code({ occupation: query, industry: query });
      suggestions = {
        Occupation: [...withoutNotCoded(content.Occupation), notCoded('Occupation')],
        Industry: [...withoutNotCoded(content.Industry), notCoded('Industry')]
      };
      for (const mode of MODES) {
        choose(mode, suggestions[mode][0]);
      }
      codedText = query;
    } catch {
      suggestions = undefined;
      fetchError = 'Coding service unavailable. Your description is saved without codes.';
      // Keep the user's text, under each field's not-coded code
      for (const mode of MODES) {
        choose(mode, { ...notCoded(mode), Title: query });
      }
    } finally {
      processing = false;
    }
  }
</script>

<Row class="mb-2 gy-2">
  <!-- Full width, with the label above: the description and the suggestion lists need the room -->
  <Col xs="12">
    <label class="form-label" for={`${idPrefix}-description`}>{label}</label>
    <div>
      <Input
        id={`${idPrefix}-description`}
        type="textarea"
        rows={2}
        placeholder="e.g. I'm a night shift nurse at a county hospital"
        bind:value={text}
        on:blur={code}
      />
      <div class="d-flex align-items-center gap-2 mt-1">
        <Button size="sm" color="secondary" outline disabled={processing || !text.trim()} on:click={code}>
          Find codes
        </Button>
        {#if processing}
          <Spinner type="border" size="sm" color="secondary" />
        {/if}
      </div>
      {#if fetchError}
        <div class="small text-danger mt-1">{fetchError}</div>
      {/if}
      {#if suggestions || occupation || industry}
        <Row class="gy-2 mt-0">
          {#each MODES as mode}
            <!-- Names the props directly, so Svelte updates it when they change -->
            {@const selected = mode === 'Occupation' ? occupation : industry}
            <!-- Side by side from md up, stacked on small screens -->
            <Col xs="12" md="6">
              {#if selected}
                <ListGroup class="border rounded" flush>
                  <ListGroupItem color="primary">
                    <h6 class="mb-0">Selected {mode.toLowerCase()}</h6>
                  </ListGroupItem>
                  <ListGroupItem>
                    <div class="d-flex justify-content-between align-items-center gap-2">
                      <!-- One line, with the full title on hover; min-width lets it shrink in the flex row -->
                      <span
                        class="text-truncate"
                        style="min-width: 0"
                        title={selected.Title}
                        data-testid={`${idPrefix}-${mode}-selected`}>{selected.Title}</span
                      >
                      {#if !isNotCoded(selected)}
                        <Button
                          close
                          aria-label={`Clear selected ${mode.toLowerCase()}`}
                          on:click={() => choose(mode, notCoded(mode))}
                        />
                      {/if}
                    </div>
                  </ListGroupItem>
                </ListGroup>
              {/if}
              {#if suggestions}
                <!-- Bootstrap list group of buttons (sveltestrap's ListGroup is always a ul) -->
                <div
                  class="list-group border rounded mt-2"
                  role="group"
                  aria-labelledby={`${idPrefix}-${mode}-suggestions`}
                >
                  <div class="list-group-item list-group-item-secondary">
                    <h6 class="mb-0" id={`${idPrefix}-${mode}-suggestions`}>{mode} suggestions</h6>
                  </div>
                  {#each suggestions[mode] as option}
                    {@const active = selected?.Code === option.Code && selected?.Title === option.Title}
                    <button
                      type="button"
                      class="list-group-item list-group-item-action border-start-0 border-end-0 text-truncate"
                      class:active
                      title={option.Title}
                      aria-pressed={active}
                      on:click={() => choose(mode, option)}
                    >
                      {option.Title}
                    </button>
                  {/each}
                </div>
              {/if}
            </Col>
          {/each}
        </Row>
      {/if}
    </div>
  </Col>
</Row>
