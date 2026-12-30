<script lang="ts">
  import FieldLabel from '$lib/components/resource-templates/FieldLabel.svelte';
  import { Button, Icon } from '@sveltestrap/sveltestrap';
  import type { BundleEntry, Observation, Resource } from "fhir/r4";
  import type { ResourceTemplateParams } from '$lib/utils/types';
  import { getEntry } from '$lib/utils/util';
  import OccupationalData from '$lib/components/resource-templates/OccupationalData.svelte';
  import { choiceDTFields, effectiveDateField } from '$lib/utils/util';
  import CodeableConcept from '$lib/components/resource-templates/CodeableConcept.svelte';
  import DateLine from '$lib/components/resource-templates/DateLine.svelte';
  import { buildObservationSeriesMap, type SparklinePoint, sparklineSeriesFor, getValueString } from '$lib/utils/observationSparkline';
  import ObservationSparkline from '$lib/components/resource-templates/ObservationSparkline.svelte';
  
  export let content: ResourceTemplateParams<Observation>; // Define a prop to pass the data to the component
  export let contained: Boolean = false;

  let resource: Observation;
  $: if (content) resource = content.resource;
  // Dated by when it was effective, else when it was issued
  $: dateField = effectiveDateField(resource);
  $: value = getValueString(resource);

  // Measured values ("120 mmHg", "1 - 3 /min", "true") are kept on one line so a number never
  // splits from its unit. Text and coded values can run long, so they wrap as usual.
  const UNBROKEN_VALUE_KEYS = new Set([
    'valueQuantity', 'valueInteger', 'valueDecimal', 'valueRange', 'valueRatio', 'valueBoolean', 'valueTime', 'valueDateTime'
  ]);
  const keepsTogether = (element: object | undefined) =>
    !!element && Object.keys(element).some((key) => UNBROKEN_VALUE_KEYS.has(key));

  const odhResourceCodes = [
    "74165-2", // Employment status
    "87510-4", // Retirement date
    "87511-2", // Combat zone period
    "11341-5", // Job history
    "21843-8", // Usual work
  ];

  let showResults = false;

  // handle Observation.hasMember references
  interface ResolvedMember {
    resource?: Observation;
    display?: string;
  }
  let members: ResolvedMember[] = [];

  $: {
    if (resource?.hasMember) {
      members = resource.hasMember.reduce<ResolvedMember[]>((acc, member) => {
        let memberFields: ResolvedMember = {};
  
        if (member.reference) {
          // "#id" points at a resource contained in this one; anything else at another entry
          const target = member.reference.startsWith('#')
            ? resource.contained?.find((contained: Resource) => contained.id === member.reference?.slice(1))
            : getEntry((content.entries ?? []) as BundleEntry[], member.reference);
          if (target?.resourceType === 'Observation') {
            memberFields.resource = target as Observation;
          }
        }
  
        if (member.display) {
          memberFields.display = member.display;
        }
  
        if (Object.keys(memberFields).length > 0) {
          acc.push(memberFields);
        }
  
        return acc;
      }, []);
    } else {
      members = [];
    }
  }

  let sparklineSeries: Array<SparklinePoint> | undefined;

  $: {
    if (content.entries) {
      const resources = content.entries.map((r) => r.resource as Observation);
      const observationSeriesMap = buildObservationSeriesMap(resources);
      sparklineSeries = sparklineSeriesFor(resource, observationSeriesMap);
    }
  }
</script>

<div class="d-flex justify-content-between align-items-center">
  <div>
    {#if odhResourceCodes.includes(resource.code?.coding?.[0].code ?? "")}
      <OccupationalData {content} />
    {:else}
      <!-- A value sits on its code's line, as "Systolic: 120 mmHg". A measured value doesn't break
           inside, so on a narrow screen it moves to the next line whole rather than splitting from
           its unit. -->
      {#if resource.code}
        <CodeableConcept codeableConcept={resource.code}>{#if value}<strong>:</strong> <span class:text-nowrap={keepsTogether(resource)}>{value}</span>{/if}</CodeableConcept>
      {:else if value}
        {value}<br>
      {/if}
      {#each resource.component ?? [] as component}
        {@const componentValue = getValueString(component)}
        {#if component.code}
          <CodeableConcept codeableConcept={component.code}>{#if componentValue}<strong>:</strong> <span class:text-nowrap={keepsTogether(component)}>{componentValue}</span>{/if}</CodeableConcept>
        {:else if componentValue}
          {componentValue}<br>
        {/if}
      {/each}
      {#if resource.note}
      {#each resource.note as note}
        {#if note.text}
          <FieldLabel>Note</FieldLabel> {note.text}<br>
        {/if}
      {/each}
      {/if}
      {#if members.length > 0}
        <Button
          class="my-1"
          size="sm"
          color={!showResults ? "secondary" : "primary"}
          outline
          on:click={() => showResults = !showResults}>
          {showResults ? 'Hide' : 'Show'}  {members.length} result{members.length > 1 ? 's' : ''} <Icon style="font-size: x-small;"name={!showResults ? "caret-down-fill" : "caret-up-fill"} />
        </Button><br>
        {#if showResults}
          <table class="table table-bordered table-sm">
            <thead>
              <tr><th>Result(s)</th></tr>
            </thead>
            <tbody>
            {#each members as member}
              <tr>
                <td>
                  <div class="mx-4">
                    {#if member.resource}
                      <svelte:self
                        content={{ resource: member.resource, entries: content.entries }}
                        contained={!!effectiveDateField(member.resource)}
                      />
                    {:else if member.display}
                      <strong>{member.display}</strong>
                    {/if}
                  </div>
                </td>
              </tr>
            {/each}
            </tbody>
          </table>
        {/if}
      {/if}
      {#if !contained && dateField}
        <DateLine fields={choiceDTFields(dateField, resource)} />
      {/if}
    {/if}
  </div>
  {#if sparklineSeries}
    <div class="d-flex justify-content-center align-items-center" style="flex: 0 0 auto; max-width: fit-content">
      <ObservationSparkline series={sparklineSeries} currentId={resource.id} />
    </div>
  {/if}
</div>
