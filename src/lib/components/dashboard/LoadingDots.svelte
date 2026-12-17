<!--
  A subtle loading indicator: three dots that pulse in turn. Each is Bootstrap's growing spinner,
  shrunk to a dot and started a little after the one before it. Takes the colour of the text
  around it.
-->
<script lang="ts">
  // The size of each dot, in rem
  export let size = 0.3;
  // What is loading, for screen readers
  export let label = 'Loading';
  let className = '';
  export { className as class };
</script>

<span class="d-inline-flex align-middle opacity-50 {className}" style="gap: {size * 0.8}rem;" role="status">
  {#each [0, 1, 2] as i}
    <span
      class="spinner-grow"
      style="--bs-spinner-width: {size}rem; --bs-spinner-height: {size}rem; --bs-spinner-animation-speed: 1.2s; animation-delay: {i * 0.2}s;"
      aria-hidden="true"
    ></span>
  {/each}
  <span class="visually-hidden">{label}</span>
</span>
