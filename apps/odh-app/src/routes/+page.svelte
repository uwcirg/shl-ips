<script lang="ts">
	import type { Bundle, Observation } from 'fhir/r4';
	import { JobDescriptionCoder, JobFieldsCoder, OdhForm } from 'odh-autocoder';

	// Job coder variants the form can use. Both take the same props and store the same values,
	// so switching keeps what's been entered.
	const JOB_CODERS = [
		{ id: 'fields', name: 'Separate job and industry fields', component: JobFieldsCoder },
		{ id: 'description', name: 'One job description (experimental)', component: JobDescriptionCoder }
	];

	let jobCoderId = JOB_CODERS[0].id;
	$: jobCoder = (JOB_CODERS.find((coder) => coder.id === jobCoderId) ?? JOB_CODERS[0]).component;

	let saved: Observation[] | undefined;

	function onsave(resources: Observation[]) {
		saved = resources;
	}

	function asBundle(resources: Observation[]): Bundle {
		return {
			resourceType: 'Bundle',
			type: 'collection',
			entry: resources.map((resource) => ({ resource }))
		};
	}

	function download() {
		if (!saved) return;
		const blob = new Blob([JSON.stringify(asBundle(saved), null, 2)], {
			type: 'application/fhir+json'
		});
		const link = document.createElement('a');
		link.href = URL.createObjectURL(blob);
		link.download = 'work-history.json';
		link.click();
		URL.revokeObjectURL(link.href);
	}
</script>

<svelte:head>
	<title>Health-Related Work Info</title>
</svelte:head>

<main class="container my-4">
	<h1 class="h3">Health-Related Work Info</h1>
	<p class="text-secondary">
		Describe your work in your own words. Each job is matched to standard occupation and
		industry codes, which you can review before saving.
	</p>

	<div class="d-flex align-items-center gap-2 mb-3">
		<label for="job-coder" class="form-label mb-0 text-nowrap">Job entry style:</label>
		<select id="job-coder" class="form-select w-auto" bind:value={jobCoderId}>
			{#each JOB_CODERS as coder}
				<option value={coder.id}>{coder.name}</option>
			{/each}
		</select>
	</div>

	<div class="card mb-4">
		<div class="card-body">
			<OdhForm resources={saved} {onsave} {jobCoder} endpoint="/api/nio-autocoder" />
		</div>
	</div>

	{#if saved}
		<section aria-labelledby="result-heading">
			<div class="d-flex align-items-center gap-2 mb-2">
				<h2 id="result-heading" class="h5 mb-0">Your work info as FHIR ({saved.length} resources)</h2>
				<button class="btn btn-sm btn-primary" on:click={download}>Download JSON</button>
			</div>
			<pre class="bg-light p-3 border rounded" data-testid="saved-json">{JSON.stringify(saved, null, 2)}</pre>
		</section>
	{/if}
</main>
