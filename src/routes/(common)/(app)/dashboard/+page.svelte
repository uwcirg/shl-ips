<script lang="ts">
  import { Col, Row } from '@sveltestrap/sveltestrap';
  import { INSTANCE_CONFIG } from '$lib/config/instance_config';
  import DashboardGreeting from '$lib/components/dashboard/DashboardGreeting.svelte';
</script>

<svelte:head>
  <title>Dashboard - {INSTANCE_CONFIG.title}</title>
</svelte:head>

<Row class="mb-2">
  <Col>
    <DashboardGreeting />
  </Col>
</Row>
