<script lang="ts">
  import { goto } from '$app/navigation';
  // /home leads to the landing page. Replace it in the history rather than adding to
  // it, so Back goes to the page before it instead of to /home, which would redirect again.
  goto('/', { replaceState: true });
</script>
