<!--
  Chat about the patient's own health record. The record held by FHIRDataService is serialized
  at submit time and sent with each question to /api/health-chat, which streams the answer back.

  The markup is split along the lines of AI chat element libraries (Conversation, Message,
  PromptInput) so those pieces can later be swapped for dedicated components.
-->
<script lang="ts">
  import { afterUpdate, getContext, onDestroy, onMount, tick } from 'svelte';
  import { useChat } from '@ai-sdk/svelte';
  import type { Message } from 'ai';
  import { Alert, Button, Icon, Input, Label, Spinner } from '@sveltestrap/sveltestrap';
  import {
    DEFAULT_HEALTH_CHAT_MODE,
    HEALTH_CHAT_API,
    MAX_TOOL_STEPS,
    SELECTABLE_MODELS,
    type SelectableModel
  } from '$lib/config/chat';
  import type FHIRDataService from '$lib/utils/FHIRDataService';
  import type { IAuthService } from '$lib/utils/types';
  import { buildRecordContext, type RecordContext } from '$lib/utils/recordContext';
  import { isRecordToolName, parseRecordToolArgs } from '$lib/config/chatTools';
  import { listRecordTypes, searchRecords } from '$lib/utils/recordTools';

  const authService: IAuthService = getContext('authService');
  const fhirDataService: FHIRDataService = getContext('fhirDataService');
  const syncing = fhirDataService.syncing;
  // Toggled by the switch above the conversation; applies from the next question on
  let useTools = DEFAULT_HEALTH_CHAT_MODE === 'tools';
  // The server's configured model: a name, null when none is configured (the user chooses
  // from SELECTABLE_MODELS instead), or undefined until the server has answered
  let configuredModel: string | null | undefined;
  let selectedModel: SelectableModel = SELECTABLE_MODELS[0];

  // The token is fetched per request so silent renewals are picked up
  async function authorizedFetch(url: RequestInfo | URL, init?: RequestInit) {
    const headers = new Headers(init?.headers);
    const token = await authService.getAccessToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  }

  onMount(async () => {
    try {
      const response = await authorizedFetch(HEALTH_CHAT_API);
      if (response.ok) configuredModel = (await response.json()).model ?? null;
    } catch {
      // Leave it unknown: no model picker, and the server falls back to its default
    }
  });

  const { messages, setMessages, input, handleSubmit, status, error, stop } = useChat({
    api: HEALTH_CHAT_API,
    // Only matters in 'tools' mode: in 'record' mode the server offers no tools, so every
    // answer takes a single step
    maxSteps: MAX_TOOL_STEPS,
    // Runs the model's tool calls against the data in the browser; the returned value is sent
    // back as the tool result and useChat asks the model again. Unknown tools and invalid
    // arguments are answered with an error result, so the model can correct the call.
    onToolCall: async ({ toolCall }) => {
      const name = toolCall.toolName;
      if (!isRecordToolName(name)) return { error: `Unknown tool: ${name}` };
      const collections = fhirDataService.getAllResourceCollections();
      switch (name) {
        case 'listRecordTypes':
          return { types: listRecordTypes(collections) };
        case 'searchRecords': {
          const parsed = parseRecordToolArgs(name, toolCall.args);
          return parsed.success ? searchRecords(collections, parsed.args) : { error: parsed.error };
        }
      }
    },
    // The mode and model are added here rather than through useChat's body option, which is
    // fixed when the hook is created, so every request (including the automatic follow-ups
    // carrying tool results) gets the controls' current values
    fetch: (url, init) => {
      const body =
        typeof init?.body === 'string'
          ? JSON.stringify({
              ...JSON.parse(init.body),
              mode: useTools ? 'tools' : 'record',
              ...(configuredModel === null && { model: selectedModel })
            })
          : init?.body;
      return authorizedFetch(url, { ...init, body });
    }
  });

  let lastContext: RecordContext | undefined;
  let conversation: HTMLElement;
  let inputElement: HTMLTextAreaElement;

  // Shown as buttons while the conversation is empty
  const SUGGESTED_QUESTIONS = [
    'What medications am I prescribed?',
    'Summarize my recent lab results.',
    'What health conditions are in my record?',
    'What should I ask my doctor about in my next visit?'
  ];

  // Fills the input rather than sending, so the question can be edited first
  function useSuggestion(suggestion: string) {
    input.set(suggestion);
    inputElement?.focus();
  }

  // Auto-scroll: sending a question scrolls to the bottom and keeps following the answer as it
  // streams in, until the user scrolls up; then it stays put until the next question.
  // Scrolling up is detected as scrollTop dropping below where auto-scroll last put it, since
  // new content only ever increases scrollHeight, never decreases scrollTop.
  let following = false;
  let followedTop = 0;

  function scrollToBottom() {
    if (!conversation) return;
    conversation.scrollTop = conversation.scrollHeight;
    followedTop = conversation.scrollTop;
  }

  function onConversationScroll() {
    if (following && conversation.scrollTop < followedTop - 1) following = false;
  }

  async function followLatest() {
    following = true;
    await tick();
    scrollToBottom();
  }

  // Width of the conversation's vertical scrollbar (0 when it isn't scrolling, or with overlay
  // scrollbars), so the Clear chat button can sit just inside it
  let scrollbarWidth = 0;
  function measureScrollbar() {
    if (!conversation) return;
    const style = getComputedStyle(conversation);
    const borders = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    const width = Math.max(0, conversation.offsetWidth - conversation.clientWidth - borders);
    // Only assign on change, since assigning schedules another update
    if (width !== scrollbarWidth) scrollbarWidth = width;
  }

  afterUpdate(() => {
    if (following) scrollToBottom();
    measureScrollbar();
  });

  $: busy = $status === 'submitted' || $status === 'streaming';
  $: canSubmit = !busy && !$syncing && $input.trim().length > 0;
  // useChat's error can't be reset from here, so clearing the chat hides the current one
  let dismissedError: Error | undefined;
  $: errorMessage = $error && $error !== dismissedError ? describeError($error) : undefined;

  // Resolves once useChat has settled after stop(): an in-flight step (e.g. a tool result being
  // applied) can still write messages until the status leaves 'submitted' / 'streaming'. The
  // timeout is a fallback in case the status never changes.
  function waitUntilIdle(timeoutMs = 2000) {
    return new Promise<void>((resolve) => {
      let unsubscribe: (() => void) | undefined;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        // subscribe() calls back synchronously, before unsubscribe is assigned
        queueMicrotask(() => unsubscribe?.());
        resolve();
      };
      const timer = setTimeout(finish, timeoutMs);
      unsubscribe = status.subscribe((s) => {
        if (s !== 'submitted' && s !== 'streaming') finish();
      });
    });
  }

  // Starts over: no history is sent with the next question, and the suggestions show again.
  // A response in progress is stopped first, and the chat is cleared once it has settled, so
  // the stopped answer can't land back in the cleared conversation.
  let clearing = false;
  async function clearChat() {
    if (clearing) return;
    clearing = true;
    if (busy) {
      stop();
      await waitUntilIdle();
    }
    clearing = false;
    setMessages([]);
    authors = {};
    lastContext = undefined;
    following = false;
    dismissedError = $error;
  }

  // Who wrote each message and when, recorded when the message first appears. The model can
  // change between questions, so each answer keeps the one that wrote it; the controls are locked
  // while answering, so the current choice is the one answering. A question's time is when it
  // was sent; an answer's is when its text starts arriving (after any tool steps), or when the
  // request ends if no text came. elapsed is the time from the question to that moment.
  let authors: Record<string, { name: string; time?: Date; elapsed?: number }> = {};
  $: answeringModel = configuredModel ?? (configuredModel === null ? selectedModel : 'Assistant');
  $: authors = stampAnswers($messages, recordAuthors($messages, authors), !busy);

  function recordAuthors(list: Message[], known: typeof authors) {
    const added = list.filter((m) => !known[m.id]);
    if (!added.length) return known;
    const next = { ...known };
    for (const m of added) {
      next[m.id] =
        m.role === 'user'
          ? { name: 'You', time: m.createdAt ? new Date(m.createdAt) : new Date() }
          : { name: answeringModel };
    }
    return next;
  }

  // Stamps answers whose text has started arriving, or all unstamped answers once the request
  // has ended (stopped, failed, or tool calls with no text)
  function stampAnswers(list: Message[], known: typeof authors, ended: boolean) {
    if (Object.values(known).every((a) => a.time)) return known;
    const now = new Date();
    let next = known;
    let asked: Date | undefined;
    for (const m of list) {
      const author = known[m.id];
      if (!author) continue;
      if (m.role === 'user') asked = author.time;
      else if (!author.time && (m.content || ended)) {
        if (next === known) next = { ...known };
        next[m.id] = { ...author, time: now, elapsed: asked && now.getTime() - asked.getTime() };
      }
    }
    return next;
  }

  // Time since the current question was sent, ticking every second while an answer is pending
  let now = Date.now();
  let ticker: ReturnType<typeof setInterval> | undefined;
  $: if (busy && !ticker) {
    now = Date.now();
    ticker = setInterval(() => (now = Date.now()), 1000);
  } else if (!busy && ticker) {
    clearInterval(ticker);
    ticker = undefined;
  }
  onDestroy(() => clearInterval(ticker));
  $: askedAt = [...$messages].reverse().find((m) => m.role === 'user');
  $: askedTime = askedAt && authors[askedAt.id]?.time;
  $: waiting = askedTime ? Math.max(0, now - askedTime.getTime()) : undefined;

  // e.g. "8s", "1m 10s", "1h 2m"
  function formatElapsed(ms: number) {
    const seconds = Math.round(ms / 1000);
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  }

  function formatTime(time: Date) {
    return time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  // Errors from the endpoint arrive as the raw response body, usually { message }
  function describeError(err: Error): string {
    try {
      const parsed = JSON.parse(err.message);
      if (typeof parsed?.message === 'string') return parsed.message;
    } catch {
      // not JSON; fall through
    }
    return err.message || 'Something went wrong.';
  }

  function describeToolResult(result: any): string {
    if (result?.totalMatches !== undefined) {
      const byType = Object.entries(result.matchesByType ?? {})
        .map(([type, n]) => `${type} ${n}`)
        .join(', ');
      return `: ${result.returned} of ${result.totalMatches} matches${byType ? ` (${byType})` : ''}`;
    }
    if (Array.isArray(result?.types)) return `: ${result.types.length} types`;
    return result?.error ? `: ${result.error}` : ': done';
  }

  function submit(event?: Event) {
    event?.preventDefault();
    if (!canSubmit) return;
    if (useTools) {
      lastContext = undefined;
      handleSubmit();
    } else {
      // Rebuilt for every question so newly imported data is included
      lastContext = buildRecordContext(fhirDataService.getAllResourceCollections());
      handleSubmit(undefined, { body: { record: lastContext.text } });
    }
    followLatest();
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      submit(event);
    }
  }
</script>

<!-- Resizing can add or remove the conversation's scrollbar without a component update -->
<svelte:window on:resize={measureScrollbar} />

<div class="health-chat d-flex flex-column gap-3">
  <p class="text-muted small mb-0">
    Ask questions about the health data you've imported. Answers are generated by AI from your
    record and may be inaccurate or incomplete. This is not medical advice; talk with your care
    team about health decisions.
  </p>

  <!-- Chat controls, locked while answering so a question and its tool follow-ups share one
       mode and one model -->
  <div class="d-flex flex-wrap justify-content-end align-items-start column-gap-4 row-gap-2">
    <div class="d-flex flex-column align-items-end">
      <!-- reverse puts the label to the left of the switch; the label inherits the muted text -->
      <Input
        type="switch"
        id="health-chat-mode"
        reverse
        bind:checked={useTools}
        disabled={busy}
        label="Enable tool calls"
        aria-describedby="health-chat-mode-help"
      />
      <span id="health-chat-mode-help" class="text-muted small">
        {useTools
          ? 'Enabled: The model will search your record as needed'
          : 'Disabled: Your record will be sent with each question'}
      </span>
    </div>

    <!-- Model picker, only when the server has no model configured -->
    {#if configuredModel === null}
      <div class="d-flex align-items-center gap-2">
        <Label for="health-chat-model" class="mb-0">Model</Label>
        <Input
          type="select"
          id="health-chat-model"
          bsSize="sm"
          class="w-auto"
          bind:value={selectedModel}
          disabled={busy}
        >
          {#each SELECTABLE_MODELS as model}
            <option value={model}>{model}</option>
          {/each}
        </Input>
      </div>
    {/if}
  </div>

  <!-- Conversation. The wrapper anchors the Clear chat button to the box's bottom right corner,
       outside the scrolling area so it stays put; the extra bottom padding lets the last
       message scroll clear of it -->
  <div class="position-relative">
  <div
    class="conversation border rounded p-3"
    class:pb-5={$messages.length > 0}
    bind:this={conversation}
    on:scroll={onConversationScroll}
    role="log"
    aria-live="polite"
    aria-label="Conversation"
  >
    {#if $messages.length === 0}
      {#if $syncing}
        <p class="text-muted text-center my-4">
          <Spinner size="sm" class="me-2" /> Loading your health data...
        </p>
      {:else}
        <!-- Suggested questions: clicking one fills the input to edit or send -->
        <p id="health-chat-suggestions" class="text-muted small text-center mt-4 mb-2">
          Not sure where to start? Try one of these:
        </p>
        <div
          class="d-flex flex-wrap justify-content-center gap-2 mb-4"
          role="group"
          aria-labelledby="health-chat-suggestions"
        >
          {#each SUGGESTED_QUESTIONS as suggestion}
            <Button
              type="button"
              color="secondary"
              outline
              size="sm"
              class="shadow-sm"
              on:click={() => useSuggestion(suggestion)}
            >
              {suggestion}
            </Button>
          {/each}
        </div>
      {/if}
    {/if}
    {#each $messages as message (message.id)}
      <!-- Author and time -->
      {@const author = authors[message.id]}
      {#if author}
        <div class="small text-muted mb-1" class:text-end={message.role === 'user'}>
          <span class="fw-semibold">{author.name}</span>
          {#if author.time}
            <time datetime={author.time.toISOString()} class="ms-1">
              {formatTime(author.time)}
            </time>
          {/if}
          {#if author.elapsed !== undefined}
            <span class="ms-2" title="Time to answer">
              <Icon name="clock-history" class="me-1" /><span class="visually-hidden"
                >Answered in</span
              >
              {formatElapsed(author.elapsed)}
            </span>
          {/if}
        </div>
      {/if}
      <!-- Tool calls made while answering (shown for testing the tools mode) -->
      {#each message.parts ?? [] as part}
        {#if part.type === 'tool-invocation'}
          <div class="text-muted small mb-1">
            <Icon name="search" class="me-1" />
            {part.toolInvocation.toolName}({JSON.stringify(part.toolInvocation.args)})
            {#if part.toolInvocation.state === 'result'}
              <span class="ms-1">{describeToolResult(part.toolInvocation.result)}</span>
            {/if}
          </div>
        {/if}
      {/each}
      {#if message.content}
      <!-- Message -->
      <div class="message d-flex mb-2" class:justify-content-end={message.role === 'user'}>
        <div
          class="message-content rounded px-3 py-2"
          class:bg-primary={message.role === 'user'}
          class:text-white={message.role === 'user'}
          class:bg-light={message.role !== 'user'}
        >
          {message.content}
        </div>
      </div>
      {/if}
    {/each}
    {#if $status === 'submitted'}
      <div class="message d-flex mb-2">
        <!-- text-nowrap overrides the bubble's pre-wrap, which turned the markup's line breaks
             into visible ones and put the timer on its own line -->
        <div class="message-content rounded px-3 py-2 bg-light text-muted text-nowrap">
          <Spinner size="sm" class="me-2" /> Thinking...
          {#if waiting !== undefined}
            <!-- Hidden from screen readers so the live conversation log isn't re-read each second -->
            <span class="ms-2" aria-hidden="true">
              <Icon name="clock-history" class="me-1" />{formatElapsed(waiting)}
            </span>
          {/if}
        </div>
      </div>
    {/if}
  </div>
  {#if $messages.length > 0}
    <!-- Solid light background so messages scrolling underneath don't show through. Offset
         from the right by the scrollbar's width (on top of m-2) to stay clear of it -->
    <Button
      type="button"
      color="light"
      size="sm"
      class="position-absolute bottom-0 end-0 m-2 border shadow-sm"
      style="right: {scrollbarWidth}px"
      disabled={clearing}
      on:click={clearChat}
    >
      <Icon name="arrow-counterclockwise" class="me-1" /> Clear chat
    </Button>
  {/if}
  </div>

  {#if errorMessage}
    <Alert color="danger" class="mb-0">{errorMessage}</Alert>
  {/if}

  {#if lastContext?.omitted}
    <Alert color="warning" class="mb-0 small">
      Your record is too large to send in full: {lastContext.omitted} of
      {lastContext.count + lastContext.omitted} items were left out of the last question.
    </Alert>
  {/if}

  <!-- PromptInput -->
  <form class="d-flex gap-2 align-items-end" on:submit={submit}>
    <label for="health-chat-input" class="visually-hidden">Ask about your health data</label>
    <textarea
      bind:this={inputElement}
      id="health-chat-input"
      class="form-control shadow"
      rows="2"
      placeholder="Ask about your health data"
      bind:value={$input}
      on:keydown={onKeydown}
      disabled={$syncing}
    />
    {#if busy}
      <Button type="button" color="secondary" on:click={stop}>
        <Icon name="stop-fill" /> Stop
      </Button>
    {:else}
      <Button type="submit" color="primary" disabled={!canSubmit} class="shadow">
        <Icon name="send" /> Send
      </Button>
    {/if}
  </form>
</div>

<style>
  .conversation {
    min-height: 12rem;
    max-height: 60vh;
    overflow-y: auto;
  }
  .message-content {
    max-width: 85%;
    /* Plain text only for now: no markdown rendering, so no HTML injection surface */
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>
