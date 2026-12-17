<!--
  A friendly action tile for the dashboard: a round icon on the left, a short bold title with a
  muted description below it, and a chevron on the right. The whole tile is one link, or, without
  `href`, one button whose clicks are passed on.

  The description can be given as text, or as the "description" slot when it needs markup
  (a loading placeholder, say).

  A long title wraps, breaking inside words if it must, so it never overflows the tile. Set
  `truncateTitle` for titles of unpredictable length (file names, web addresses) to keep them on
  one line, cut short with an ellipsis; the full title is then shown on hover.
-->
<script lang="ts">
  import { Button, Icon } from '@sveltestrap/sveltestrap';

  export let href: string | undefined = undefined;
  // A Bootstrap Icons name, such as "hospital"
  export let icon: string;
  export let title: string;
  export let description: string | undefined = undefined;
  // The icon's colour: a Bootstrap theme colour, or one of the extra palette colours given
  // text and subtle background utilities in _common_utilities.scss
  export let color:
    | 'primary'
    | 'secondary'
    | 'success'
    | 'info'
    | 'warning'
    | 'danger'
    | 'purple'
    | 'orange'
    | 'pink' = 'primary';
  export let truncateTitle = false;
</script>

<Button
  {href}
  on:click
  color="light"
  class="border w-100 h-100 d-flex align-items-center gap-3 text-start p-3 rounded-3 shadow-sm"
>
  <span
    class="rounded-circle bg-{color}-subtle text-{color} d-inline-flex align-items-center justify-content-center flex-shrink-0"
    style="width: 2.5rem; height: 2.5rem;"
    aria-hidden="true"
  >
    <Icon name={icon} class="fs-5" />
  </span>
  <span class="flex-grow-1 min-w-0">
    <span
      class="d-block fw-semibold {truncateTitle ? 'text-truncate' : 'text-break'}"
      title={truncateTitle ? title : undefined}
    >
      {title}
    </span>
    {#if $$slots.description || description}
      <small class="d-block text-body-secondary">
        <slot name="description">{description}</slot>
      </small>
    {/if}
  </span>
  <Icon name="chevron-right" class="text-body-secondary flex-shrink-0" aria-hidden="true" />
</Button>
