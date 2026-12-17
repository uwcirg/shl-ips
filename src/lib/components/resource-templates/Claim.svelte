<script lang="ts">
  import FieldLabel from '$lib/components/resource-templates/FieldLabel.svelte';
  import { Badge, Button, Icon } from '@sveltestrap/sveltestrap';
  import type { BundleEntry, Claim, Condition, Procedure, Reference } from 'fhir/r4';
  import type { ResourceTemplateParams } from '$lib/utils/types';
  import CodeableConcept from '$lib/components/resource-templates/CodeableConcept.svelte';
  import DateLine from '$lib/components/resource-templates/DateLine.svelte';
  import StatusBadge from '$lib/components/resource-templates/StatusBadge.svelte';
  import { choiceDTFields, formatMoney, getCodeLabel, getEntry } from '$lib/utils/util';

  export let content: ResourceTemplateParams<Claim>; // Define a prop to pass the data to the component

  let resource: Claim;
  $: if (content) resource = content.resource;

  let statusShown = false;
  let showProcedures = false;
  let showServices = false;

  // Text for a referenced Condition or Procedure: its code, else the reference's own display.
  // getEntry returns the resource itself, not its bundle entry.
  function referencedCodeText(reference: Reference | undefined, entries: BundleEntry[] | undefined): string {
    const target = reference?.reference ? getEntry((entries ?? []) as BundleEntry[], reference.reference) : undefined;
    const code = target?.resourceType === 'Condition' || target?.resourceType === 'Procedure'
      ? getCodeLabel((target as Condition | Procedure).code)
      : '';
    return code || reference?.display || '';
  }

  // What the claim is for, each listed once
  $: diagnoses = [...new Set(
    (resource.diagnosis ?? [])
      .map((diagnosis) => diagnosis.diagnosisCodeableConcept
        ? getCodeLabel(diagnosis.diagnosisCodeableConcept)
        : referencedCodeText(diagnosis.diagnosisReference, content.entries))
      .filter((text): text is string => !!text)
  )];

  type ProcedureComponent = NonNullable<Claim['procedure']>[number];
  const procedureName = (procedure: ProcedureComponent, entries: BundleEntry[] | undefined) =>
    procedure.procedureCodeableConcept
      ? getCodeLabel(procedure.procedureCodeableConcept)
      : referencedCodeText(procedure.procedureReference, entries);

  // A lone procedure or service is shown as one line: its name, then any details in brackets
  const withDetails = (text: string, details: string[]) => {
    const shown = details.filter(Boolean);
    return shown.length > 0 ? `${text} (${shown.join(', ')})` : text;
  };
  const serviceLine = (item: NonNullable<Claim['item']>[number]) =>
    withDetails(getCodeLabel(item.productOrService), [item.net ? `cost ${formatMoney(item.net)}` : '']);
</script>

<StatusBadge status={resource.status} bind:visible={statusShown} />
{#if resource.type}
  <Badge color="primary">
    {getCodeLabel(resource.type)}
  </Badge>
{/if}
{#if statusShown || resource.type}
  <br>
{/if}
{#if diagnoses.length > 0}
  <FieldLabel>Diagnosis</FieldLabel> {diagnoses.join(', ')}<br>
{/if}
{#if resource.provider?.display}
  <FieldLabel>Provider</FieldLabel> {resource.provider.display}<br>
{/if}
{#if resource.insurance?.[0]?.coverage?.display}
  <FieldLabel>Insurance</FieldLabel> {resource.insurance[0].coverage.display}<br>
{/if}
{#if resource.total}
  <FieldLabel>Total</FieldLabel> {formatMoney(resource.total)}<br>
{/if}
{#if resource.procedure?.length === 1}
  <FieldLabel>Procedure</FieldLabel> {withDetails(procedureName(resource.procedure[0], content.entries), [getCodeLabel(resource.procedure[0].type?.[0])])}<br>
{:else if resource.procedure?.length}
  <Button
    class="my-1"
    size="sm"
    color={!showProcedures ? "secondary" : "primary"}
    outline
    on:click={() => showProcedures = !showProcedures}>
    {showProcedures ? 'Hide' : 'Show'}  {resource.procedure.length} procedure{resource.procedure.length > 1 ? 's' : ''} <Icon style="font-size: x-small;" name={!showProcedures ? "caret-down-fill" : "caret-up-fill"} />
  </Button><br>
  {#if showProcedures}
    <table class="table table-bordered table-sm">
      <thead>
        <tr>
          <th>Procedure</th>
          <th>Type</th>
        </tr>
      </thead>
      <tbody>
      {#each resource.procedure as procedure}
        <tr>
          <td>
            {#if procedure.procedureCodeableConcept}
              <CodeableConcept codeableConcept={procedure.procedureCodeableConcept} bold={false} />
            {:else}
              {referencedCodeText(procedure.procedureReference, content.entries)}
            {/if}
          </td>
          <td>
            {#if procedure.type?.[0]}
              <CodeableConcept codeableConcept={procedure.type[0]} bold={false} />
            {/if}
          </td>
        </tr>
      {/each}
      </tbody>
    </table>
  {/if}
{/if}
{#if resource.item?.length === 1}
  <FieldLabel>Service</FieldLabel> {serviceLine(resource.item[0])}<br>
{:else if resource.item?.length}
  <Button
    class="my-1"
    size="sm"
    color={!showServices ? "secondary" : "primary"}
    outline
    on:click={() => showServices = !showServices}>
    {showServices ? 'Hide' : 'Show'}  {resource.item.length} service{resource.item.length > 1 ? 's' : ''} <Icon style="font-size: x-small;" name={!showServices ? "caret-down-fill" : "caret-up-fill"} />
  </Button><br>
  {#if showServices}
    <table class="table table-bordered table-sm">
      <thead>
        <tr>
          <th>Service</th>
          <th>Cost</th>
        </tr>
      </thead>
      <tbody>
        {#each resource.item as item}
          <tr>
            <td><CodeableConcept codeableConcept={item.productOrService} bold={false} /></td>
            <td>{formatMoney(item.net)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
{/if}
{#if resource.created}
  <DateLine label="Created" fields={choiceDTFields("created", resource)} />
{/if}
{#if resource.billablePeriod}
  <DateLine label="Billable for" fields={choiceDTFields("billablePeriod", resource)} />
{/if}
