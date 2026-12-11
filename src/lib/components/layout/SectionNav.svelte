<script context="module" lang="ts">
  import { Icon } from '@sveltestrap/sveltestrap';
  export interface SectionNavItem {
    title: string;
    // The element a click scrolls to. Leave unset until it exists (e.g. before mount); items
    // without an element are listed but do nothing.
    element?: HTMLElement | null;
    // Shown beside the title when defined. Leave undefined for no count.
    count?: number;
  }
</script>

<script lang="ts">
  import { getContext, onMount, tick } from 'svelte';
  import { readable, type Readable } from 'svelte/store';
  import { fly } from 'svelte/transition';
  import type { IAuthService } from '$lib/utils/types';

  // A table of contents for a long page: lists sections, highlights the one in view, and jumps
  // to one on click. From md up it is a column beside the content that sticks below the app's
  // header. Below md it collapses to a small floating pill at the bottom of the viewport showing
  // the section in view (a "you are here" indicator); tapping it opens the full list upward, and
  // picking a section jumps there and collapses it again. The pill sits at the right edge so it
  // stays out of the middle of the content and grows leftward. On signed-in phones the pill rides
  // just above the app's bottom tab bar.
  //
  //   <SectionNav sections={[{ title: 'Medications', element: medsEl, count: 4 }, ...]} />
  //
  // Navigation never touches the URL: the page's fragment may carry other state (e.g. a SHL), so
  // entries are buttons that scroll the window, not #anchor links.
  export let sections: SectionNavItem[] = [];
  export let label = 'Sections';
  // Leaves room at the top for something floated over it (e.g. the compact filters)
  export let inset = false;
  // Whether the lone "Back to top" circle (shown when there is a single section) is in view. It
  // slides in from the right edge when this turns true, e.g. in step with the compact filters.
  export let revealed = true;

  // --- Offsets ------------------------------------------------------------------------------
  // When signed in, the app shows a floating tab bar over the top of the viewport while scrolling
  // (same condition as in Header), so the sticky nav and jumps need to clear it. It only exists
  // from sm up (signed-in phones get a bottom bar instead); keep this in step with the CSS below.
  const FLOATING_NAV_MIN_WIDTH = 576;
  const JUMP_CLEARANCE_REM = 1.25;
  // Width from which the nav column (and the floated controls beside it) shows; keep in step with
  // the CSS below. Height of the floated controls plus a gap, for narrower screens.
  const NAV_MIN_WIDTH = 768;
  const FLOATING_CONTROLS_REM = 3.5;

  const authService = getContext<IAuthService | undefined>('authService');
  const authenticated: Readable<boolean> = authService?.authenticated ?? readable(false);
  const user = authService?.user ?? readable(null);
  $: signedIn = !!($authenticated && $user);

  // Px the floating tab bar covers at the top of the viewport right now
  function overlayHeight(): number {
    if (!signedIn || window.innerWidth < FLOATING_NAV_MIN_WIDTH) return 0;
    const header = getComputedStyle(document.documentElement).getPropertyValue('--header-height');
    return parseFloat(header) || 64;
  }

  // Px from the top of the viewport at which a jump lands its element
  function jumpOffset(): number {
    const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    // Below md the floated controls sit over the content instead of beside it (see the CSS below)
    const floating = inset && window.innerWidth < NAV_MIN_WIDTH ? FLOATING_CONTROLS_REM : 0;
    return overlayHeight() + (JUMP_CLEARANCE_REM + floating) * rootFontSize;
  }

  // --- Active section (scroll-spy) --------------------------------------------------------
  let activeElement: HTMLElement | null | undefined;
  $: if (!sections.some(({ element }) => element && element === activeElement)) {
    activeElement = sections.find(({ element }) => element)?.element;
  }

  // The active section is the last one (in list order) whose top has reached the spy line, a
  // fixed fraction of the way down the viewport. Every element switches at that same line, whatever
  // the size of its neighbours (a rule like "first one visible in the top part of the screen"
  // makes a short section hold the highlight until it scrolls off, so the switch happens at
  // a different place for each section).
  //
  // The line is never above where a jump lands an element, so a section you just jumped to counts
  // as reached. Near the end of the page it slides down to the bottom edge: the page runs out of
  // scroll, so the last (short) sections could otherwise never get their tops up to the line. The
  // slide is gradual, so the active section can't flip back and forth as you scroll.
  //
  // This reads live positions on each scroll frame rather than remembering what an
  // IntersectionObserver last reported: a fast scroll can carry an element past the line between
  // two frames without any event, and remembered state then goes stale.
  const SPY_LINE = 0.40; // fraction of the viewport height, from the top
  const JUMP_SLACK_PX = 8;
  // A jump from the nav keeps its section active while the page scrolls there
  let lockUntil = 0;
  let frame = 0;

  function spyLinePx(): number {
    const viewport = window.innerHeight;
    const base = Math.max(SPY_LINE * viewport, jumpOffset() + JUMP_SLACK_PX);
    const remaining = Math.max(0, document.documentElement.scrollHeight - (window.scrollY + viewport));
    const slideSpan = viewport - base;
    if (slideSpan <= 0) return viewport;
    return base + slideSpan * (1 - Math.min(remaining / slideSpan, 1));
  }

  function updateActive() {
    if (performance.now() < lockUntil) return;
    const line = spyLinePx();
    let reached: HTMLElement | undefined;
    let firstRendered: HTMLElement | undefined;
    for (const { element } of sections) {
      // Skip elements that aren't rendered (e.g. in a hidden tab), which would read as zero-sized at the top
      if (!element || element.getClientRects().length === 0) continue;
      firstRendered ??= element;
      if (element.getBoundingClientRect().top <= line) reached = element;
    }
    // Before the first section reaches the line (top of the page), the first section is the
    // active one; keeping the previous value would leave a stale section shown as sections load in
    activeElement = reached ?? firstRendered ?? activeElement;
  }

  function scheduleUpdate() {
    if (frame || typeof requestAnimationFrame === 'undefined') return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      updateActive();
    });
  }

  // Installed as an app (standalone/fullscreen): Header pads the bottom tab bar by 1.5rem (pb-4)
  // there, so it is taller and the pill needs to clear that too. Same check as Header's pwaMode.
  let pwaMode = false;

  onMount(() => {
    pwaMode = window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);
    scheduleUpdate();
    return () => {
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      if (frame) cancelAnimationFrame(frame);
    };
  });

  // Re-evaluate when the list changes (e.g. elements appearing once the page has rendered)
  $: if (sections) scheduleUpdate();

  // --- Collapsed (small screen) menu ------------------------------------------------------
  let open = false;
  let pillEl: HTMLElement;
  const menuId = `section-nav-menu-${Math.random().toString(36).slice(2, 8)}`;

  // With a single section there is nothing to choose between: the nav is just "Back to top"
  $: single = sections.length === 1;
  $: activeIndex = sections.findIndex(({ element }) => !!element && element === activeElement);
  $: activeItem = activeIndex >= 0 ? sections[activeIndex] : undefined;

  function onWindowClick(event: MouseEvent) {
    if (open && pillEl && !pillEl.contains(event.target as Node)) open = false;
  }

  function onKeydown(event: KeyboardEvent) {
    if (open && event.key === 'Escape') {
      open = false;
      pillEl?.querySelector<HTMLElement>('.section-nav-toggle')?.focus();
    }
  }

  function select(element: HTMLElement | null | undefined) {
    open = false;
    jumpTo(element);
  }

  // Not smooth in the installed app (pwaMode): a smooth scroll there leaves the fixed bottom tab bar
  // and the pill untappable on iOS until the next touch scroll
  const scrollBehavior = (): ScrollBehavior =>
    pwaMode || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';

  // Scrolls to the top of the page; the section in view then updates as the scroll passes
  function scrollToTop() {
    lockUntil = 0;
    window.scrollTo({ top: 0, behavior: scrollBehavior() });
  }

  const slideDuration = () =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200;

  function topFromMenu() {
    open = false;
    scrollToTop();
    pillEl?.querySelector<HTMLElement>('.section-nav-toggle')?.focus({ preventScroll: true });
  }

  // Fades the edges of a scrolling list that have more content beyond them. Each fade grows from
  // nothing to full over its first FADE_PX of scrolling, so it eases in and out with the scroll;
  // the CSS reads the sizes from --fade-top and --fade-bottom.
  const FADE_PX = 24;

  function scrollFade(node: HTMLElement) {
    function update() {
      const hiddenBelow = node.scrollHeight - node.clientHeight - node.scrollTop;
      node.style.setProperty('--fade-top', `${Math.min(node.scrollTop, FADE_PX)}px`);
      node.style.setProperty('--fade-bottom', `${Math.max(0, Math.min(hiddenBelow, FADE_PX))}px`);
    }
    node.addEventListener('scroll', update, { passive: true });
    // The list's box resizes with the viewport; its contents change as sections come and go
    const resize = new ResizeObserver(update);
    resize.observe(node);
    const mutation = new MutationObserver(update);
    mutation.observe(node, { childList: true, subtree: true, characterData: true });
    update();
    return {
      destroy() {
        node.removeEventListener('scroll', update);
        resize.disconnect();
        mutation.disconnect();
      }
    };
  }

  // Keeps the active entry in view within a list that scrolls on its own (the sidebar column, or
  // the pill's menu), clear of the edge fades. Scrolls only the list, never the page.
  let navList: HTMLElement | undefined;
  let menuList: HTMLElement | undefined;

  function revealActive(list: HTMLElement | undefined, behavior: ScrollBehavior) {
    const item = list?.querySelector<HTMLElement>('[aria-current="true"]');
    // A list that is hidden (the sidebar below md) has no size to scroll within
    if (!list || !item || list.clientHeight === 0) return;
    const itemTop = item.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    const itemBottom = itemTop + item.offsetHeight;
    if (itemTop - FADE_PX < list.scrollTop) {
      list.scrollTo({ top: Math.max(0, itemTop - FADE_PX), behavior });
    } else if (itemBottom + FADE_PX > list.scrollTop + list.clientHeight) {
      list.scrollTo({ top: itemBottom + FADE_PX - list.clientHeight, behavior });
    }
  }

  // A list the user is pointing at, or has just scrolled, stays where they put it. Otherwise a
  // scroll that runs past the end of the list carries on into the page, changes the active
  // section, and the list jumps back to show it.
  const USER_HOLD_MS = 1500;
  const lastUsed = new WeakMap<HTMLElement, number>();
  const hovered = new WeakSet<HTMLElement>();

  function holdWhileUsed(node: HTMLElement) {
    const used = () => lastUsed.set(node, performance.now());
    // Mouse only: a touch's pointer leaves when the finger lifts, so the time above covers touch
    const enter = (event: PointerEvent) => { if (event.pointerType === 'mouse') hovered.add(node); };
    const leave = () => hovered.delete(node);
    node.addEventListener('wheel', used, { passive: true });
    node.addEventListener('touchmove', used, { passive: true });
    node.addEventListener('keydown', used);
    node.addEventListener('pointerenter', enter);
    node.addEventListener('pointerleave', leave);
    return {
      destroy() {
        node.removeEventListener('wheel', used);
        node.removeEventListener('touchmove', used);
        node.removeEventListener('keydown', used);
        node.removeEventListener('pointerenter', enter);
        node.removeEventListener('pointerleave', leave);
      }
    };
  }

  const inUse = (list: HTMLElement | undefined) =>
    !!list && (hovered.has(list) || performance.now() - (lastUsed.get(list) ?? -Infinity) < USER_HOLD_MS);

  // Follow the active section as the page scrolls (after the DOM has marked the new item current)
  $: if (activeElement !== undefined && typeof window !== 'undefined') {
    tick().then(() => {
      if (!inUse(navList)) revealActive(navList, scrollBehavior());
      if (!inUse(menuList)) revealActive(menuList, scrollBehavior());
    });
  }
  // The pill's menu is built when opened: start it already showing the active entry
  $: if (menuList) revealActive(menuList, 'instant');

  function jumpTo(element: HTMLElement | null | undefined) {
    if (!element) return;
    activeElement = element;
    lockUntil = performance.now() + 800;
    const top = element.getBoundingClientRect().top + window.scrollY - jumpOffset();
    window.scrollTo({ top: Math.max(0, top), behavior: scrollBehavior() });
    // Move focus with the view so keyboard and screen reader users land on the section: its
    // heading if it has one, else the element itself
    const target = element.querySelector<HTMLElement>('h1, h2, h3, h4, h5, h6') ?? element;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.setAttribute('data-section-nav-target', '');
    target.focus({ preventScroll: true });
  }
</script>

<svelte:window on:click={onWindowClick} on:keydown={onKeydown} />

{#if !single}
<nav class="section-nav" class:signed-in={signedIn} class:inset aria-label={label}>
  <ul class="section-nav-list list-unstyled mb-0" use:scrollFade use:holdWhileUsed bind:this={navList}>
    {#each sections as { title, element, count }}
      <li>
        <button
          type="button"
          class="section-nav-item"
          class:active={!!element && element === activeElement}
          aria-current={!!element && element === activeElement ? 'true' : undefined}
          on:click={() => jumpTo(element)}
        >
          <span>{title}</span>
          {#if count !== undefined}<span class="section-nav-count">{count}</span>{/if}
        </button>
      </li>
    {/each}
  </ul>
  <button type="button" class="section-nav-item section-nav-top" on:click={scrollToTop}>
    <span>Back to top</span>
    <Icon class="section-nav-icon" name="chevron-up" />
  </button>
</nav>
{/if}

{#if sections.length > 0}
  <nav
    class="section-nav-pill"
    class:signed-in={signedIn}
    class:pwa={pwaMode}
    class:open
    class:single
    aria-label={label}
    bind:this={pillEl}
  >
    {#if single}
      {#if revealed}
        <button
          type="button"
          class="section-nav-toggle section-nav-circle rounded-circle"
          aria-label="Scroll to top"
          on:click={scrollToTop}
          in:fly={{ x: 80, duration: slideDuration() }}
          out:fly={{ x: 80, duration: slideDuration() }}
        >
          <Icon class="section-nav-icon section-nav-icon-lg" name="chevron-up" />
        </button>
      {/if}
    {:else}
    {#if open}
      <div class="section-nav-menu shadow rounded-4" id={menuId}>
        <ul class="section-nav-list list-unstyled mb-0" use:scrollFade use:holdWhileUsed bind:this={menuList}>
          {#each sections as { title, element, count }}
            <li>
              <button
                type="button"
                class="section-nav-item"
                class:active={!!element && element === activeElement}
                aria-current={!!element && element === activeElement ? 'true' : undefined}
                on:click={() => select(element)}
              >
                <span>{title}</span>
                {#if count !== undefined}<span class="section-nav-count">{count}</span>{/if}
              </button>
            </li>
          {/each}
        </ul>
        <button type="button" class="section-nav-item section-nav-top" on:click={topFromMenu}>
          <span>Back to top</span>
          <Icon class="section-nav-icon" name="chevron-up" />
        </button>
      </div>
    {/if}
    <button
      type="button"
      class="section-nav-toggle rounded-pill"
      aria-expanded={open}
      aria-controls={open ? menuId : undefined}
      on:click={() => (open = !open)}
    >
      <span class="section-nav-current" aria-live="polite">{activeItem?.title ?? label}</span>
      <Icon class="section-nav-icon section-nav-chevron" name="chevron-up" />
    </button>
    {/if}
  </nav>
{/if}


<style>
  /* Section titles aren't interactive, so don't draw a focus box around them */
  :global([data-section-nav-target]:focus) {
    outline: none;
  }
  .section-nav {
    /* Space the floating app tab bar takes at the top of the viewport while scrolling */
    --section-nav-overlay: 0px;
    display: none;
  }
  @media (min-width: 576px) {
    .section-nav.signed-in {
      --section-nav-overlay: var(--header-height, 64px);
    }
  }
  /* Shown from md up; below md the pill takes over */
  @media (min-width: 768px) {
    /* Only the section list scrolls (.section-nav-list), so "Back to top" stays at the bottom of
       the column, and the inset below stays put instead of scrolling away */
    .section-nav {
      display: flex;
      flex-direction: column;
      position: sticky;
      top: calc(var(--section-nav-overlay) + 1rem);
      align-self: start;
      max-height: calc(100vh - var(--section-nav-overlay) - 2rem);
    }
    /* Height of the floating compact filters plus a gap: the list starts below them, so its
       sections never scroll underneath them */
    .section-nav.inset {
      padding-top: 3rem;
    }
  }
  /* Below md: the collapsed pill */
  .section-nav-pill {
    /* Clearance above the viewport's bottom edge; signed-in phones add the app's bottom tab bar */
    --section-nav-bottom: 1.75rem;
    position: fixed;
    right: calc(1rem + env(safe-area-inset-right, 0px));
    bottom: calc(var(--section-nav-bottom) + env(safe-area-inset-bottom, 0px));
    z-index: 1020; /* under the app's tab bars (1030) */
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.8rem;
    width: max-content;
    max-width: calc(100vw - 2rem);
  }
  @media (max-width: 575.98px) {
    .section-nav-pill.signed-in {
      --section-nav-bottom: calc(var(--header-height, 64px) + 1.25rem);
    }
    /* Keep the extra in step with the pb-4 Header gives the tab bar in PWA mode */
    .section-nav-pill.signed-in.pwa {
      --section-nav-bottom: calc(var(--header-height, 64px) + 1.5rem + 1.25rem);
    }
  }
  @media (min-width: 768px) {
    /* The lone "Back to top" circle stays at every width: there is no sidebar to take over */
    .section-nav-pill:not(.single) {
      display: none;
    }
  }
  .section-nav-toggle {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    max-width: 100%;
    padding: 0.7rem 1.25rem;
    /* Filled with the primary color, with a stronger shadow, so it stands out from the content
       it floats over */
    border: 1px solid var(--bs-primary);
    background-color: var(--bs-primary);
    color: #fff;
    font-size: 1rem;
    box-shadow: var(--bs-box-shadow-lg);
    cursor: pointer;
  }
  /* The lone "Back to top" button: a circle instead of a pill */
  .section-nav-circle {
    justify-content: center;
    flex: none;
    width: 3rem;
    height: 3rem;
    /* Not the toggle's 100%: against the pill's shrink-to-fit width that resolves to 0 */
    max-width: none;
    padding: 0;
  }
  .section-nav-toggle:hover {
    filter: brightness(0.92);
  }
  .section-nav-toggle:focus-visible {
    outline: 3px solid var(--bs-primary-border-subtle, #9ec5fe);
    outline-offset: 2px;
  }
  .section-nav-current {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }
  /* Bootstrap icon chevrons:
    Center and remove the font baseline offset
    Thicken the text stroke
  */
  :global(.section-nav-icon) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    font-size: 1.15em;
    line-height: 1;
    -webkit-text-stroke: 1px currentColor;
  }
  :global(.section-nav-icon::before) {
    vertical-align: 0;
    line-height: 1;
  }
  :global(.section-nav-icon-lg) {
    font-size: 1.2rem;
    -webkit-text-stroke: 1.3px currentColor;
  }
  :global(.section-nav-chevron) {
    transition: transform 0.2s;
  }
  .open :global(.section-nav-chevron) {
    transform: rotate(180deg);
  }
  .section-nav-menu {
    width: 18rem;
    max-width: calc(100vw - 2rem);
    max-height: calc(100vh - 9rem - var(--header-height, 64px));
    /* Only the section list scrolls, so "Back to top" is always visible at the bottom */
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding: 0.4rem;
    border: 1px solid var(--bs-border-color, #dee2e6);
    background-color: var(--bs-body-bg, #fff);
  }
  @media (prefers-reduced-motion: reduce) {
    :global(.section-nav-chevron) {
      transition: none;
    }
  }
  .section-nav-list {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    /* Fade out the edges that have more list beyond them (sizes set by scrollFade) */
    -webkit-mask-image: linear-gradient(
      to bottom,
      transparent,
      #000 var(--fade-top, 0px),
      #000 calc(100% - var(--fade-bottom, 0px)),
      transparent
    );
    mask-image: linear-gradient(
      to bottom,
      transparent,
      #000 var(--fade-top, 0px),
      #000 calc(100% - var(--fade-bottom, 0px)),
      transparent
    );
  }
  .section-nav-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    padding: 0.4rem 0.65rem;
    border: 0;
    border-left: 3px solid transparent;
    border-radius: 0.375rem;
    background: none;
    color: var(--bs-body-color);
    font-size: 0.9rem;
    text-align: left;
    cursor: pointer;
  }
  .section-nav-item:hover {
    background-color: var(--bs-tertiary-bg, #f8f9fa);
  }
  .section-nav-item.active {
    border-left-color: var(--bs-primary);
    background-color: var(--bs-secondary-bg, #e9ecef);
    font-weight: 600;
  }
  /* Sits apart from the section list, at the bottom of the menu */
  .section-nav-top {
    flex: 0 0 auto;
    margin-top: 0.4rem;
    border-top: 1px solid var(--bs-border-color, #dee2e6);
    border-top-left-radius: 0;
    border-top-right-radius: 0;
    color: var(--bs-secondary-color, #6c757d);
  }
  .section-nav-count {
    flex: 0 0 auto;
    font-size: 0.75rem;
    font-weight: 400;
    color: var(--bs-secondary-color, #6c757d);
  }
</style>
