<script lang="ts">
  import { Icon, Progress, Spinner } from '@sveltestrap/sveltestrap';
  import { StateManager } from '$lib/utils/StateManager';

  export let status: StateManager;
  export let isLoading: boolean = false;
  export let size="sm";
  export let color="secondary";
  // Show a progress bar instead of the spinner when the status says how far along loading is
  export let showProgress = false;

  $: isLoading = $status?.state === StateManager.State.LOADING;
  // How far along loading is (0 to 1), when the dataset's status says
  $: progress = $status?.state === StateManager.State.LOADING ? $status.progress : undefined;
</script>

{#if $status?.state === StateManager.State.LOADING}
  <slot name="loader" {progress}>
    {#if showProgress && progress !== undefined}
      <!-- Progress runs its value through parseInt, so give it a whole-number percentage -->
      <Progress
        value={Math.round(progress * 100)}
        max={100}
        {color}
        class="w-100"
        style="height: 0.35rem; min-width: 2rem;"
        aria-label="Loading"
      />
    {:else}
      <Spinner color={color} size={size} />
    {/if}
  </slot>
{:else if $status?.state === StateManager.State.ERROR}
  <slot name="error">
    <Icon name="exclamation-triangle" class="text-danger" size={size}/>
  </slot>
{:else}
  <slot name="content">
    <slot/>
  </slot>
{/if}
