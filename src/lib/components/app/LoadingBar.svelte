<script lang="ts">
  import { Progress } from '@sveltestrap/sveltestrap';

  // Progress of datasets loading in, shown as a bar and a count. Updates on its own as each page
  // of each dataset comes in, independent of when the list below applies the new data.
  export let done = 0;
  export let total = 0;
  // How far along the bar is, in datasets: `done` plus the estimated share of the unfinished ones
  // already loaded. Defaults to `done`.
  export let progress: number | undefined = undefined;
  let className = '';
  export { className as class };

  // Progress runs its value and max through parseInt, which would drop a fraction of a dataset,
  // so give it a whole-number percentage instead
  $: percent = total > 0 ? Math.round(((progress ?? done) / total) * 100) : 0;
</script>

<div class={className} role="status" aria-live="polite">
  <div class="d-flex justify-content-between small text-secondary mb-1">
    <span>Loading your data</span>
    <span>{done} of {total} sources</span>
  </div>
  <Progress value={percent} max={100} color="primary" style="height: 0.35rem;" aria-label="Loading your data" />
</div>
