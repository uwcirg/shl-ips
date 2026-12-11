<!--
  A list of activity on the user's summaries, as a table in a card: each row has a round icon
  (blue for views, green for changes to a link), a description, and when it happened. Used for
  one summary's activity on its page, and for recent activity across all of them on the dashboard.

  A row with `href` is a link as a whole.
-->
<script context="module" lang="ts">
  export interface ActivityRow {
    // Unique among the rows
    key: string;
    // 'access' for a view; 'change' for anything that happened to the link itself
    kind: 'access' | 'change';
    // A Bootstrap Icons name
    icon: string;
    description: string;
    // When it happened, as it should be shown
    when: string;
    href?: string;
  }
</script>

<script lang="ts">
  import { Card, Icon, Table } from '@sveltestrap/sveltestrap';

  export let rows: ActivityRow[];
</script>

<Card class="activity-card border-0 shadow-sm overflow-hidden">
  <Table responsive hover borderless class="activity-table mb-0">
    <tbody>
      {#each rows as row (row.key)}
        <tr class:position-relative={row.href}>
          <td class="align-middle pe-0" style="width: 1%;">
            <span
              class="activity-badge rounded-circle d-inline-flex align-items-center justify-content-center"
              class:bg-primary-subtle={row.kind === 'access'}
              class:text-primary={row.kind === 'access'}
              class:bg-success-subtle={row.kind === 'change'}
              class:text-success={row.kind === 'change'}
            >
              <Icon name={row.icon} />
            </span>
          </td>
          <td class="align-middle">
            {#if row.href}
              <a href={row.href} class="stretched-link text-reset text-decoration-none">{row.description}</a>
            {:else}
              {row.description}
            {/if}
          </td>
          <td class="align-middle text-end text-nowrap text-body-secondary small">{row.when}</td>
        </tr>
      {/each}
    </tbody>
  </Table>
</Card>

<style>
  :global(.activity-card) {
    border-radius: 0.75rem;
  }
  :global(.activity-table td) {
    padding: 0.75rem 1rem;
  }
  :global(.activity-table tr + tr td) {
    border-top: 1px solid rgba(0, 0, 0, 0.06);
  }
  .activity-badge {
    width: 2rem;
    height: 2rem;
    font-size: 0.9rem;
  }
</style>
