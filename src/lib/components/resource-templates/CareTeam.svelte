<script lang="ts">
  import FieldLabel from '$lib/components/resource-templates/FieldLabel.svelte';
  import type { BundleEntry, CareTeam, Condition, HumanName, Reference, Resource } from 'fhir/r4';
  import type { ResourceTemplateParams } from '$lib/utils/types';
  import DateLine from '$lib/components/resource-templates/DateLine.svelte';
  import StatusBadge from '$lib/components/resource-templates/StatusBadge.svelte';
  import { getCodeLabel, getEntry } from '$lib/utils/util';
  import { parseTypeId } from '$lib/utils/referenceIndex';

  export let content: ResourceTemplateParams<CareTeam>; // Define a prop to pass the data to the component

  let resource: CareTeam;
  $: if (content) resource = content.resource;

  // getEntry returns the resource itself, not its bundle entry
  const resolve = (reference: Reference | undefined, entries: BundleEntry[] | undefined): Resource | undefined =>
    reference?.reference ? getEntry((entries ?? []) as BundleEntry[], reference.reference) : undefined;

  function humanName(name: HumanName | undefined): string {
    if (!name) return '';
    const parts = [...(name.prefix ?? []), ...(name.given ?? []), name.family].filter(Boolean);
    return parts.length > 0 ? parts.join(' ') : name.text ?? '';
  }

  // A member's name from the resource it references (a Practitioner, Organization, ...), else the
  // reference's own display
  function memberName(member: Reference | undefined, entries: BundleEntry[] | undefined): string {
    const target = resolve(member, entries) as { name?: string | HumanName[] } | undefined;
    const name = typeof target?.name === 'string' ? target.name : humanName(target?.name?.[0]);
    return name || member?.display || '';
  }

  // Why the team exists: its reason codes, then the referenced Conditions' codes (else the
  // reference's own display), each listed once
  $: reasons = [...new Set([
    ...(resource.reasonCode ?? []).map(getCodeLabel),
    ...(resource.reasonReference ?? []).map((reference) => {
      const target = resolve(reference, content.entries);
      const conditionText = target?.resourceType === 'Condition' ? getCodeLabel((target as Condition).code) : '';
      return conditionText || reference.display;
    })
  ].filter((text): text is string => !!text))];

  // The patient is a member of their own care team, which says nothing worth showing
  function isPatient(member: Reference | undefined, entries: BundleEntry[] | undefined): boolean {
    if (!member) return false;
    if (member.type === 'Patient') return true;
    if (member.reference && member.reference === resource.subject?.reference) return true;
    if (member.reference && parseTypeId(member.reference)?.[0] === 'Patient') return true;
    return resolve(member, entries)?.resourceType === 'Patient';
  }

  // The same person is often listed once per role, so list each member once with all their roles
  $: members = (() => {
    const byMember = new Map<string, { name: string, roles: string[] }>();
    for (const participant of resource.participant ?? []) {
      if (isPatient(participant.member, content.entries)) continue;
      const name = memberName(participant.member, content.entries);
      const key = participant.member?.reference ?? name;
      if (!key || !name) continue;
      const entry = byMember.get(key) ?? { name, roles: [] };
      for (const role of (participant.role ?? []).map(getCodeLabel)) {
        if (role && !entry.roles.includes(role)) entry.roles.push(role);
      }
      byMember.set(key, entry);
    }
    return [...byMember.values()];
  })();
</script>

<StatusBadge status={resource.status} br />

{#if resource.name}
  <strong>{resource.name}</strong><br>
{/if}

{#if reasons.length > 0}
  <FieldLabel>Reason</FieldLabel> {reasons.join(', ')}<br>
{/if}

{#if members.length > 0}
  <ul class="list-unstyled mb-0">
    {#each members as member}
      <li>{member.name} {#if member.roles.length > 0}<span class="text-secondary">({member.roles.join(', ')})</span>{/if}</li>
    {/each}
  </ul>
{/if}

{#if resource.period}
  <DateLine period fields={{ period: resource.period }} />
{/if}
