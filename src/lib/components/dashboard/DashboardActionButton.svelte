<!--
  A friendly action tile for the dashboard: a round icon on the left, a short bold title with a
  muted description below it, and a chevron on the right. The whole tile is one link.

  The description can be given as text, or as the "description" slot when it needs markup
  (a loading placeholder, say).
-->
<script lang="ts">
  import { Button, Icon } from '@sveltestrap/sveltestrap';

  export let href: string;
  // A Bootstrap Icons name, such as "hospital"
  export let icon: string;
  export let title: string;
  export let description: string | undefined = undefined;
  // A Bootstrap theme colour for the icon
  export let color: 'primary' | 'secondary' | 'success' | 'info' | 'warning' | 'danger' = 'primary';
</script>

<Button
  {href}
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
  <span class="flex-grow-1">
    <span class="d-block fw-semibold">{title}</span>
    {#if $$slots.description || description}
      <small class="d-block text-body-secondary">
        <slot name="description">{description}</slot>
      </small>
    {/if}
  </span>
  <Icon name="chevron-right" class="text-body-secondary flex-shrink-0" aria-hidden="true" />
</Button>
