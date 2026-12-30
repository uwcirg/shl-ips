/***
A display unit is what a list row renders: either a single resource, or a group
of related resources shown together (e.g. a series of Observations sharing a code).

Every grouper runs over the full set of resources, so a resource can appear in
any number of groups, including several from one grouper (e.g. an Observation in
its own series and also under the DiagnosticReport that references it). A group
needs at least two members, and a resource only gets a standalone row when no
group contains it. Group membership is display-only: include/exclude state
lives on the resource, so every appearance of it stays in sync.

  createCategorizedStore(input, { groupers: [diagnosticReportGrouper, observationSeriesGrouper] });
***/

import type { CategorizedResource } from '$lib/stores/categorizedResources';
import type { ReferenceIndex } from '$lib/utils/referenceIndex';
import type { DeviceUseStatement, DiagnosticReport, Encounter, MedicationAdministration, MedicationRequest, MedicationStatement, Observation } from 'fhir/r4';
import {
  buildObservationPanels,
  buildObservationSeries,
  chartScalesFor,
  type ChartLine
} from '$lib/utils/observationSparkline';
import { getCodeLabel } from '$lib/utils/util';

export interface SingleUnit {
  kind: 'single';
  item: CategorizedResource;
}

export interface GroupUnit<T = unknown> {
  kind: 'group';
  groupType: string;               // which grouper made it; picks the template to render
  key: string;                     // stable per-group key, unique within a groupType
  members: CategorizedResource[];  // sorted by the store's sort; members[0] is the primary unless there's an anchor
  anchor?: CategorizedResource;    // resource the group is built around (e.g. a DiagnosticReport); sets category and sort position
  data: T;                         // grouper-specific payload for the template
}

export type DisplayUnit = SingleUnit | GroupUnit;

export interface GroupResult<T = unknown> {
  key: string;
  members: CategorizedResource[];
  anchor?: CategorizedResource;
  data: T;
}

export interface Grouper<T = unknown> {
  type: string;
  group(items: CategorizedResource[], index: ReferenceIndex): GroupResult<T>[];
}

// The resources a unit draws on: its one resource, or every member of a group
export const unitItems = (unit: DisplayUnit): CategorizedResource[] =>
  unit.kind === 'single' ? [unit.item] : unit.members;

// A key that stays with a unit as the list around it changes, for keyed {#each} blocks. A resource
// has at most one standalone row, and a group's key is unique within its grouper.
export const unitKey = (unit: DisplayUnit): string =>
  unit.kind === 'single' ? `single:${unit.item.rh.tempId}` : `${unit.groupType}:${unit.key}`;

export const OBSERVATION_SERIES = 'observationSeries';

export interface ObservationSeriesData {
  // One line per unit scale (at most two) for a plain value series, one per component for a panel.
  // A series' members can include points that are in neither scale, which have no point on a line.
  lines: ChartLine[];
}

// Observations with a numeric value that share a code with at least one other Observation become
// a series. Values in different units are charted on separate scales. Panels (e.g. blood pressure) whose numeric values live in
// components group by panel code, with one line per component. Sources are merged; each
// point carries its source.
export const observationSeriesGrouper: Grouper<ObservationSeriesData> = {
  type: OBSERVATION_SERIES,
  group: (items) => observationChartGroups(items)
};

// The charts that observationSeriesGrouper makes, also used to tell which Observations are in one
function observationChartGroups(items: CategorizedResource[]): GroupResult<ObservationSeriesData>[] {
  const byTempId = new Map(items.map(item => [item.rh.tempId, item]));
  const seriesItems = items.map(item => ({ id: item.rh.tempId, resource: item.rh.resource, source: item.source }));
  const results: GroupResult<ObservationSeriesData>[] = [];

  for (const [key, series] of buildObservationSeries(seriesItems)) {
    if (series.length < 2) continue;
    // Without a unit used by more than one observation there is nothing to chart
    const scales = chartScalesFor(series);
    if (scales.length === 0) continue;
    const members = series.map(point => byTempId.get(point.id)!);
    const first = members[0].rh.resource as Observation;
    const label = getCodeLabel(first.code);
    const lines: ChartLine[] = scales.map((scale, axis) => ({
      key: `${key}|${scale.unit}`,
      label,
      unit: scale.unitLabel,
      axis,
      points: scale.points
    }));
    results.push({ key, members, data: { lines } });
  }

  for (const [key, panel] of buildObservationPanels(seriesItems)) {
    // Components in different units can't share one axis, so leave those as single rows
    if (panel.memberIds.size < 2 || panel.unitCodes.size > 1) continue;
    const members = [...panel.memberIds].map(id => byTempId.get(id)!);
    results.push({ key: `panel:${key}`, members, data: { lines: panel.lines } });
  }
  return results;
}

export const OBSERVATION_MEMBERS = 'observationMembers';

// Observations reachable through the hasMember references of the given ones, at any depth (a panel
// of panels), leaving out those already shown. Group templates offer these for hasMember
// resolution, so a member that is itself a panel can show its own members.
function nestedMembers(
  start: CategorizedResource[],
  shown: CategorizedResource[],
  index: ReferenceIndex,
  byTempId: Map<string, CategorizedResource>
): CategorizedResource[] {
  const seen = new Set(shown.map(item => item.rh.tempId));
  const found: CategorizedResource[] = [];
  const queue = [...start];
  while (queue.length > 0) {
    const item = queue.shift()!;
    for (const ref of (item.rh.resource as Observation).hasMember ?? []) {
      const target = ref.reference ? index.resolve(ref.reference, item.source) : undefined;
      const resolved = target ? byTempId.get(target.rh.tempId) : undefined;
      if (resolved?.rh.resource.resourceType !== 'Observation' || seen.has(resolved.rh.tempId)) continue;
      seen.add(resolved.rh.tempId);
      found.push(resolved);
      queue.push(resolved);
    }
  }
  return found;
}

// The Observations a DiagnosticReport's result[] references, in the report's order, plus the
// display text of results that couldn't be resolved
function reportResults(
  item: CategorizedResource,
  index: ReferenceIndex,
  byTempId: Map<string, CategorizedResource>
): { results: CategorizedResource[], unresolved: string[] } {
  const observations = new Map<string, CategorizedResource>();
  const unresolved: string[] = [];
  for (const ref of (item.rh.resource as DiagnosticReport).result ?? []) {
    const target = ref.reference ? index.resolve(ref.reference, item.source) : undefined;
    const resolved = target ? byTempId.get(target.rh.tempId) : undefined;
    if (resolved?.rh.resource.resourceType === 'Observation') {
      observations.set(resolved.rh.tempId, resolved);
    } else if (ref.display) {
      unresolved.push(ref.display);
    }
  }
  return { results: [...observations.values()], unresolved };
}

export interface ObservationMembersData {
  parent: CategorizedResource;
  members: CategorizedResource[]; // the referenced Observations, in the parent's own hasMember order
  unresolved: string[];           // display text of members that couldn't be resolved
  nested: CategorizedResource[];  // the members' own hasMember Observations, at any depth
}

// An Observation that points at others with hasMember (e.g. a panel or battery) plus the
// Observations it references, which are shown under it. The parent is the anchor, so the group sorts
// and categorizes as the parent. An Observation that is already in a chart keeps that display, and a
// parent none of whose members resolve stays a single row. A panel that is a DiagnosticReport's
// result is shown with its members inside that report, so it gets no group of its own.
export const observationMembersGrouper: Grouper<ObservationMembersData> = {
  type: OBSERVATION_MEMBERS,
  group(items, index) {
    const byTempId = new Map(items.map(item => [item.rh.tempId, item]));
    const charted = new Set(observationChartGroups(items).flatMap(result => result.members.map(m => m.rh.tempId)));
    const reported = new Set(items
      .filter(item => item.rh.resource.resourceType === 'DiagnosticReport')
      .flatMap(item => reportResults(item, index, byTempId).results.map(result => result.rh.tempId)));
    const results: GroupResult<ObservationMembersData>[] = [];
    for (const item of items) {
      if (item.rh.resource.resourceType !== 'Observation') continue;
      if (charted.has(item.rh.tempId) || reported.has(item.rh.tempId)) continue;
      const hasMember = (item.rh.resource as Observation).hasMember ?? [];
      const members = new Map<string, CategorizedResource>();
      const unresolved: string[] = [];
      for (const ref of hasMember) {
        const target = ref.reference ? index.resolve(ref.reference, item.source) : undefined;
        const resolved = target ? byTempId.get(target.rh.tempId) : undefined;
        if (resolved?.rh.resource.resourceType === 'Observation') {
          members.set(resolved.rh.tempId, resolved);
        } else if (ref.display) {
          unresolved.push(ref.display);
        }
      }
      if (members.size === 0) continue;
      const memberItems = [...members.values()];
      results.push({
        key: `members:${item.rh.tempId}`,
        members: [item, ...memberItems],
        anchor: item,
        data: { parent: item, members: memberItems, unresolved, nested: nestedMembers(memberItems, [item, ...memberItems], index, byTempId) }
      });
    }
    return results;
  }
};

export const DIAGNOSTIC_REPORT = 'diagnosticReport';

export interface DiagnosticReportData {
  report: CategorizedResource;
  results: CategorizedResource[]; // the referenced Observations, in the report's own result order, less any that are members of another result
  unresolved: string[];           // display text of results that couldn't be resolved
  nested: CategorizedResource[];  // the results' own hasMember Observations, at any depth
}

// A DiagnosticReport plus the Observations its result[] references. The report is the anchor,
// so the group sorts and categorizes as the report. An Observation referenced by several
// reports appears in each. Reports with no resolvable Observation results stay single rows.
// If a DiagnosticReport has a panel result Observation, that panel's members are only shown
// under the panel result.
export const diagnosticReportGrouper: Grouper<DiagnosticReportData> = {
  type: DIAGNOSTIC_REPORT,
  group(items, index) {
    const byTempId = new Map(items.map(item => [item.rh.tempId, item]));
    const results: GroupResult<DiagnosticReportData>[] = [];
    for (const item of items) {
      if (item.rh.resource.resourceType !== 'DiagnosticReport') continue;
      const { results: resultItems, unresolved } = reportResults(item, index, byTempId);
      if (resultItems.length === 0) continue;
      // What each result reaches through hasMember. A result is left out of the top level when
      // another result reaches it but it doesn't reach that one back, so a cycle keeps both.
      const reach = new Map(resultItems.map(result =>
        [result.rh.tempId, new Set(nestedMembers([result], [result], index, byTempId).map(m => m.rh.tempId))]));
      const underAnother = (result: CategorizedResource) => resultItems.some(other =>
        other !== result
        && reach.get(other.rh.tempId)!.has(result.rh.tempId)
        && !reach.get(result.rh.tempId)!.has(other.rh.tempId));
      const topLevel = resultItems.filter(result => !underAnother(result));
      results.push({
        key: `report:${item.rh.tempId}`,
        members: [item, ...resultItems],
        anchor: item,
        data: { report: item, results: topLevel, unresolved, nested: nestedMembers(topLevel, topLevel, index, byTempId) }
      });
    }
    return results;
  }
};

export const MEDICATION = 'medication';

// The resource types that point at a Medication with medicationReference
export type MedicationParent = MedicationStatement | MedicationRequest | MedicationAdministration;
const MEDICATION_PARENT_TYPES = new Set(['MedicationStatement', 'MedicationRequest', 'MedicationAdministration']);

export interface MedicationData {
  parent: CategorizedResource;     // the MedicationStatement, MedicationRequest or MedicationAdministration
  medication: CategorizedResource;
}

// A MedicationStatement, MedicationRequest or MedicationAdministration plus the Medication it
// references. The parent is the anchor: it carries the clinical record (status, dosage, dates), so
// the group sorts and is categorized as it. A Medication shared by several is shown under each.
// Ones whose medication can't be resolved (a contained one, or only a code) stay single rows.
export const medicationGrouper: Grouper<MedicationData> = {
  type: MEDICATION,
  group(items, index) {
    const byTempId = new Map(items.map(item => [item.rh.tempId, item]));
    const results: GroupResult<MedicationData>[] = [];
    for (const item of items) {
      if (!MEDICATION_PARENT_TYPES.has(item.rh.resource.resourceType)) continue;
      const reference = (item.rh.resource as MedicationParent).medicationReference?.reference;
      const target = reference ? index.resolve(reference, item.source) : undefined;
      const medication = target ? byTempId.get(target.rh.tempId) : undefined;
      if (medication?.rh.resource.resourceType !== 'Medication') continue;
      results.push({
        key: `medication:${item.rh.tempId}`,
        members: [item, medication],
        anchor: item,
        data: { parent: item, medication }
      });
    }
    return results;
  }
};

export const DEVICE_USE_STATEMENT = 'deviceUseStatement';

export interface DeviceUseStatementData {
  statement: CategorizedResource;
  device: CategorizedResource;
}

// A DeviceUseStatement plus the Device it points to. The statement is the anchor: it has exactly
// one device and carries the clinical record (status, timing, reason, site), so the group sorts
// and is categorized as the statement. A Device shared by several statements is shown under each.
// Statements whose device can't be resolved (e.g. a contained one) stay single rows.
export const deviceUseStatementGrouper: Grouper<DeviceUseStatementData> = {
  type: DEVICE_USE_STATEMENT,
  group(items, index) {
    const byTempId = new Map(items.map(item => [item.rh.tempId, item]));
    const results: GroupResult<DeviceUseStatementData>[] = [];
    for (const item of items) {
      if (item.rh.resource.resourceType !== 'DeviceUseStatement') continue;
      const reference = (item.rh.resource as DeviceUseStatement).device?.reference;
      const target = reference ? index.resolve(reference, item.source) : undefined;
      const device = target ? byTempId.get(target.rh.tempId) : undefined;
      if (device?.rh.resource.resourceType !== 'Device') continue;
      results.push({
        key: `device:${item.rh.tempId}`,
        members: [item, device],
        anchor: item,
        data: { statement: item, device }
      });
    }
    return results;
  }
};

export const ENCOUNTER = 'encounter';

export interface EncounterData {
  encounter: CategorizedResource;
  // The resources the Encounter references directly, by the reference text it uses for each
  related: Record<string, CategorizedResource>;
}

// What an Encounter's direct references may point at: its service provider, its participants
// and its locations.
const ENCOUNTER_RELATED_TYPES = new Set([
  'Organization',
  'Practitioner',
  'PractitionerRole',
  'RelatedPerson',
  'Location'
]);

// An Encounter plus the resources it references directly (serviceProvider, participant.individual
// and location.location). Only those direct references are followed: a PractitionerRole that
// merely points at a participating Practitioner is not pulled in. The Encounter is the anchor.
// A resource referenced by several Encounters is shown under each. An Encounter none of whose
// references resolve stays a single row.
export const encounterGrouper: Grouper<EncounterData> = {
  type: ENCOUNTER,
  group(items, index) {
    const byTempId = new Map(items.map(item => [item.rh.tempId, item]));
    const results: GroupResult<EncounterData>[] = [];
    for (const item of items) {
      if (item.rh.resource.resourceType !== 'Encounter') continue;
      const encounter = item.rh.resource as Encounter;
      const references = [
        encounter.serviceProvider?.reference,
        ...(encounter.participant ?? []).map(participant => participant.individual?.reference),
        ...(encounter.location ?? []).map(location => location.location?.reference)
      ];
      const related: Record<string, CategorizedResource> = {};
      for (const reference of references) {
        if (!reference || reference in related) continue;
        const target = index.resolve(reference, item.source);
        const resolved = target ? byTempId.get(target.rh.tempId) : undefined;
        if (resolved && ENCOUNTER_RELATED_TYPES.has(resolved.rh.resource.resourceType)) {
          related[reference] = resolved;
        }
      }
      // Different references can reach the same resource, so list each member once
      const members = [item, ...new Set(Object.values(related))];
      if (members.length < 2) continue;
      results.push({
        key: `encounter:${item.rh.tempId}`,
        members,
        anchor: item,
        data: { encounter: item, related }
      });
    }
    return results;
  }
};

export const defaultGroupers: Grouper[] = [
  diagnosticReportGrouper,
  observationSeriesGrouper,
  observationMembersGrouper,
  medicationGrouper,
  deviceUseStatementGrouper,
  encounterGrouper
];

export function buildDisplayUnits(
  items: CategorizedResource[],
  index: ReferenceIndex,
  groupers: Grouper[] = defaultGroupers
): DisplayUnit[] {
  const units: DisplayUnit[] = [];
  // Resources that appear in at least one group, and so get no standalone row
  const grouped = new Set<string>();
  for (const grouper of groupers) {
    // Every grouper sees every resource, and a resource may appear in any number of
    // groups, including several from the same grouper (e.g. one Medication shown under
    // each MedicationRequest that references it, or an Observation in its own series
    // and under the DiagnosticReport that references it).
    for (const result of grouper.group(items, index)) {
      const seen = new Set<string>();
      const members = result.members.filter(m => !seen.has(m.rh.tempId) && seen.add(m.rh.tempId));
      if (members.length < 2) continue;
      members.forEach(m => grouped.add(m.rh.tempId));
      units.push({ kind: 'group', groupType: grouper.type, key: result.key, members, anchor: result.anchor, data: result.data });
    }
  }
  for (const item of items) {
    if (!grouped.has(item.rh.tempId)) units.push({ kind: 'single', item });
  }
  return units;
}
