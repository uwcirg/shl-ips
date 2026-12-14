<script lang="ts">
  import FieldLabel from '$lib/components/resource-templates/FieldLabel.svelte';
  import { Badge, Button, Icon } from '@sveltestrap/sveltestrap';
  import type { BundleEntry, ExplanationOfBenefit, Procedure, Reference } from 'fhir/r4';
  import type { ResourceTemplateParams } from '$lib/utils/types';
  import CodeableConcept from '$lib/components/resource-templates/CodeableConcept.svelte';
  import DateLine from '$lib/components/resource-templates/DateLine.svelte';
  import StatusBadge from '$lib/components/resource-templates/StatusBadge.svelte';
  import { choiceDTFields, formatMoney, getCodeLabel, getEntry } from '$lib/utils/util';

  export let content: ResourceTemplateParams<ExplanationOfBenefit>; // Define a prop to pass the data to the component

  let resource: ExplanationOfBenefit;
  $: if (content) resource = content.resource;

  let statusShown = false;
  let showProcedures = false;
  let showServices = false;

  function outcomeBadgeColor(outcome: string) {
    if (outcome == 'queued') {
      return 'info';
    } else if (outcome == 'partial') {
      return 'warning';
    } else if (outcome == 'error') {
      return 'danger';
    } else {
      return 'secondary';
    }
  }

  // Text for a referenced Procedure: its code, else the reference's own display.
  // getEntry returns the resource itself, not its bundle entry.
  function procedureText(reference: Reference | undefined, entries: BundleEntry[] | undefined): string {
    const target = reference?.reference ? getEntry((entries ?? []) as BundleEntry[], reference.reference) : undefined;
    const code = target?.resourceType === 'Procedure' ? getCodeLabel((target as Procedure).code) : '';
    return code || reference?.display || '';
  }

  // The patient's share of an item's cost, from its coinsurance adjudication
  const copay = (item: NonNullable<ExplanationOfBenefit['item']>[number]) =>
    item.adjudication?.find((adjudication) =>
      adjudication.category?.coding?.some((coding) => coding.code === 'coinsurance')
    )?.amount;

  // The usual values say nothing worth a badge: a finished adjudication, of an ordinary claim
  $: showOutcome = !!resource.outcome && resource.outcome !== 'complete';
  $: showUse = !!resource.use && resource.use !== 'claim';

  type ProcedureComponent = NonNullable<ExplanationOfBenefit['procedure']>[number];
  const procedureName = (procedure: ProcedureComponent, entries: BundleEntry[] | undefined) =>
    procedure.procedureCodeableConcept
      ? getCodeLabel(procedure.procedureCodeableConcept)
      : procedureText(procedure.procedureReference, entries);

  // A lone procedure or service is shown as one line: its name, then any details in brackets
  const withDetails = (text: string, details: string[]) => {
    const shown = details.filter(Boolean);
    return shown.length > 0 ? `${text} (${shown.join(', ')})` : text;
  };
  const serviceLine = (item: NonNullable<ExplanationOfBenefit['item']>[number]) => {
    const copayAmount = copay(item);
    return withDetails(getCodeLabel(item.productOrService), [
      copayAmount ? `copay ${formatMoney(copayAmount)}` : '',
      item.net ? `insurance ${formatMoney(item.net)}` : ''
    ]);
  };
</script>

<StatusBadge status={resource.status} bind:visible={statusShown} />
{#if showOutcome}
  <Badge color={outcomeBadgeColor(resource.outcome)}>
    {resource.outcome}
  </Badge>
{/if}
<!-- Nearly every EoB explains a claim, so only a preauthorization or predetermination is badged -->
{#if showUse}
  <Badge color="primary">
    {resource.use}
  </Badge>
{/if}
{#if statusShown || showOutcome || showUse}
  <br>
{/if}
{#if resource.insurance?.[0]?.coverage?.display}
  <FieldLabel>Insurance</FieldLabel> {resource.insurance[0].coverage.display}<br>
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
              {procedureText(procedure.procedureReference, content.entries)}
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
          <th>Copay</th>
          <th>Insurance</th>
        </tr>
      </thead>
      <tbody>
        {#each resource.item as item}
          <tr>
            <td><CodeableConcept codeableConcept={item.productOrService} bold={false} /></td>
            <td>{formatMoney(copay(item))}</td>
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