/**
 * Pure logic behind the dashboard page: the greeting, how imported sources are grouped and
 * described, the state of the user's summaries, and the status notes and hints shown to the
 * user. Kept free of stores and components so the rules can be tested on their own.
 */
import { CATEGORIES, METHODS } from '$lib/config/tags';
import { isPatientCollection, isProviderCollection } from '$lib/utils/resourceCollectionUtils';
import type { ActivityEntry, SHLAdminParams } from '$lib/utils/types';

// A summary is "expiring soon" when it expires within this many days
export const EXPIRING_SOON_DAYS = 7;
// An expired summary gets a status note only for this many days after it expired
export const RECENTLY_EXPIRED_DAYS = 30;
// Records from a provider are flagged as possibly out of date after this many days
export const STALE_SOURCE_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

// One imported dataset, as described by ResourceCollection.getTags() plus the time it was last
// imported (the dataset Patient's meta.lastUpdated)
export interface SourceInfo {
  category: string;
  method: string;
  source: string;
  sourceName: string;
  lastUpdated?: string;
}

export type SourceType = 'provider' | 'insurance' | 'care-planning' | 'personal-notes' | 'other';

export interface DashboardNotice {
  id: string;
  // A status note is about the state of the user's data; a hint suggests something to do next
  kind: 'status' | 'hint';
  color: 'warning' | 'info' | 'secondary' | 'primary';
  icon: string;
  message: string;
  action?: { label: string; href: string };
}

// Links the notices can point to. A notice whose target isn't available in this instance's
// configuration is left out (hints) or shown without an action (status notes).
export interface DashboardLinks {
  // The "add data from your healthcare provider" form
  provider?: string;
  // The "add data from your insurance provider" form
  insurance?: string;
  // The page for reviewing the user's health records
  records?: string;
  // The Add Data page, listing every way to import data
  addData?: string;
  // The Personal Health Notes section of the Add Data page
  story?: string;
  // The page for creating a new summary
  share?: string;
  // The page listing all of the user's summaries
  summaries?: string;
  // Import forms available in this instance, by method
  forms?: Record<string, string>;
}

// The parts of an instance's page configuration (INSTANCE_CONFIG.pages) the dashboard links to
export interface DashboardPagesConfig {
  data?: {
    sections?: Array<{
      category: string;
      forms?: Array<{ method: string; advanced?: boolean }>;
    }>;
  };
  manage?: unknown;
  share?: unknown;
  summaries?: unknown;
}

/**
 * The links the dashboard can offer in this instance, worked out from its page configuration.
 * A link is left out when its page or form isn't configured, and forms marked as advanced are
 * left out unless advanced features are shown.
 */
export function getDashboardLinks(pages: DashboardPagesConfig, showAdvanced: boolean): DashboardLinks {
  const sections = pages.data?.sections ?? [];
  const forms: Record<string, string> = {};
  for (const section of sections) {
    for (const form of section.forms ?? []) {
      if (form.advanced && !showAdvanced) continue;
      forms[form.method] = `/data/add/${section.category}/${form.method}`;
    }
  }
  const hasStorySection = sections.some((section) => section.category === CATEGORIES.PATIENT_STORY);
  return {
    provider: forms[METHODS.PROVIDER_HEALTH_RECORD_SOF],
    insurance: forms[METHODS.PROVIDER_HEALTH_RECORD_CARINBB],
    records: pages.manage ? '/data/manage' : undefined,
    addData: pages.data ? '/data' : undefined,
    // Each section's card on the Add Data page has its category as its id
    story: hasStorySection ? `/data#${CATEGORIES.PATIENT_STORY}` : undefined,
    share: pages.share ? '/share' : undefined,
    summaries: pages.summaries ? '/summaries' : undefined,
    forms
  };
}

export function getGreeting(hour: number): string {
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  return 'Good evening';
}

const PROVIDER_METHODS: string[] = [
  METHODS.PROVIDER_HEALTH_RECORD_SOF,
  METHODS.PROVIDER_HEALTH_RECORD_SOF_SEARCH,
  METHODS.PROVIDER_HEALTH_RECORD_TEFCA
];
const INSURANCE_METHODS: string[] = [METHODS.PROVIDER_HEALTH_RECORD_CARINBB];
const CARE_PLANNING_METHODS: string[] = [
  METHODS.ADVANCE_DIRECTIVES_SEARCH,
  METHODS.ADVANCE_DIRECTIVES_CREATE_POLST
];

// Groups a source by what it means to the user. Checked in order, so a created POLST counts as
// a care planning document rather than as personal health notes.
export function getSourceType(source: SourceInfo): SourceType {
  if (PROVIDER_METHODS.includes(source.method)) return 'provider';
  if (INSURANCE_METHODS.includes(source.method)) return 'insurance';
  if (CARE_PLANNING_METHODS.includes(source.method)) return 'care-planning';
  if (isPatientCollection(source)) return 'personal-notes';
  return 'other';
}

export function hasSourceType(sources: SourceInfo[], type: SourceType): boolean {
  return sources.some((source) => getSourceType(source) === type);
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

// When a dataset was imported, in ms; 0 (sorting last) when that isn't known
function importTime(source: SourceInfo): number {
  const time = source.lastUpdated ? new Date(source.lastUpdated).getTime() : NaN;
  return isNaN(time) ? 0 : time;
}

// The datasets the user imported most recently, newest first. Only imports count: data the
// user wrote themselves (personal notes, created POLSTs) is left out.
export function getRecentImports<T extends SourceInfo>(sources: T[], count: number): T[] {
  return sources
    .filter((source) => !isPatientCollection(source))
    .sort((a, b) => importTime(b) - importTime(a))
    .slice(0, count);
}

// A one-line description of an imported dataset, such as "Jun 5, 2026 · 42 records". Leave out
// the number of records when it isn't known (the dataset hasn't loaded in, or couldn't be) to
// give just the date; without a known date either, this is empty.
export function describeImport(lastUpdated: string | undefined, recordCount?: number): string {
  const date = lastUpdated ? new Date(lastUpdated) : undefined;
  const parts = [
    date && !isNaN(date.getTime()) ? formatDay(date) : undefined,
    recordCount !== undefined ? plural(recordCount, 'record') : undefined
  ];
  return parts.filter((part) => part !== undefined).join(' · ');
}

export type ShlExpiryStatus = 'none' | 'active' | 'expiring' | 'expired';

export function getShlExpiryStatus(shl: SHLAdminParams, now: Date): ShlExpiryStatus {
  if (typeof shl.exp !== 'number') return 'none';
  const msLeft = shl.exp * 1000 - now.getTime();
  if (msLeft <= 0) return 'expired';
  if (msLeft <= EXPIRING_SOON_DAYS * DAY_MS) return 'expiring';
  return 'active';
}

// Whether a summary can still be opened. Links deactivated on the server are only known here
// if the list reports `active: false`; otherwise this relies on the expiration date.
export function isActiveShl(shl: SHLAdminParams, now: Date): boolean {
  return shl.active !== false && getShlExpiryStatus(shl, now) !== 'expired';
}

// A summary's state for showing it in a list: 'inactive' when the server reports it deactivated,
// otherwise its expiry status, with a short description such as "Expires Jun 5, 2026". An
// inactive summary's description still gives its expiration, e.g. "Inactive · Expires Jun 5, 2026".
export function describeShlExpiry(
  shl: SHLAdminParams,
  now: Date
): { status: ShlExpiryStatus | 'inactive'; text: string } {
  const status = getShlExpiryStatus(shl, now);
  let text = 'No expiration';
  if (status !== 'none') {
    const date = formatDay(new Date((shl.exp as number) * 1000));
    text = status === 'expired' ? `Expired ${date}` : `Expires ${date}`;
  }
  if (shl.active === false) return { status: 'inactive', text: `Inactive · ${text}` };
  return { status, text };
}

// The label shown for a summary. `index` is its position in the user's list of summaries.
export function getShlLabel(shl: SHLAdminParams, index: number): string {
  return shl.label || `Summary ${index + 1}`;
}

function latestFileTime(shl: SHLAdminParams): number {
  const times = (shl.files ?? [])
    .map((file) => (file.added ? new Date(file.added).getTime() : NaN))
    .filter((time) => !isNaN(time));
  return times.length ? Math.max(...times) : NaN;
}

// The user's most recent summaries, newest first, each with its position in the full list.
// Summaries have no creation date, so this goes by the newest file added to each one and,
// where that is missing, treats later entries in the list as newer.
export function getRecentShls(
  shls: SHLAdminParams[],
  count: number
): Array<{ shl: SHLAdminParams; index: number }> {
  return shls
    .map((shl, index) => ({ shl, index, time: latestFileTime(shl) }))
    .sort((a, b) => {
      const aHasTime = !isNaN(a.time);
      const bHasTime = !isNaN(b.time);
      if (aHasTime && bHasTime && a.time !== b.time) return b.time - a.time;
      if (aHasTime !== bHasTime) return aHasTime ? -1 : 1;
      return b.index - a.index;
    })
    .slice(0, count)
    .map(({ shl, index }) => ({ shl, index }));
}

// Lifecycle events the user doesn't cause themselves, which are worth showing in their activity
// feed. The server doesn't say who caused an event, so events the user may have made (label,
// expiry or content changes, deactivating a link) are left out: they already know about those.
const DASHBOARD_ACTIVITY_EVENTS = ['expired'];

export interface DashboardActivity {
  // The entry's time, for keying and ordering
  time: string;
  shlId: string;
  // 'access' for a view; 'change' for something that happened to the link itself
  kind: 'access' | 'change';
  icon: string;
  // e.g. "“For Dr. Lee” viewed by Dr. Lee's office"
  text: string;
  // e.g. "2 hours ago"
  when: string;
}

/**
 * The newest entries for the dashboard's activity feed, described for showing: views of the
 * user's summaries by others, and events the user didn't cause (see DASHBOARD_ACTIVITY_EVENTS).
 * Entries for summaries not in `shls` (deleted ones, say) are left out, since there is nothing
 * to show or link to for them.
 */
export function getDashboardActivity(
  entries: ActivityEntry[],
  shls: SHLAdminParams[],
  count: number,
  now: Date
): DashboardActivity[] {
  const labels = new Map(shls.map((shl, index) => [shl.id, getShlLabel(shl, index)]));
  const activity: DashboardActivity[] = [];
  for (const entry of entries) {
    if (activity.length >= count) break;
    const label = labels.get(entry.shlId);
    if (label === undefined) continue;
    const when = formatTimeAgo(new Date(entry.time), now);
    if (entry.kind === 'access') {
      if (entry.isOwner) continue;
      activity.push({
        time: entry.time,
        shlId: entry.shlId,
        kind: 'access',
        icon: 'eye',
        text: entry.recipient ? `“${label}” viewed by ${entry.recipient}` : `“${label}” viewed`,
        when
      });
    } else if (DASHBOARD_ACTIVITY_EVENTS.includes(entry.eventType)) {
      activity.push({
        time: entry.time,
        shlId: entry.shlId,
        kind: 'change',
        icon: 'hourglass-bottom',
        text: `“${label}” expired`,
        when
      });
    }
  }
  return activity;
}

// How long ago something happened, e.g. "just now", "5 minutes ago", "yesterday", "3 days ago";
// a date for anything a month or more ago
export function formatTimeAgo(time: Date, now: Date): string {
  const elapsedMs = now.getTime() - time.getTime();
  if (isNaN(elapsedMs)) return '';
  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 1) return 'just now';
  const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (minutes < 60) return relative.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return relative.format(-hours, 'hour');
  const days = Math.floor(hours / 24);
  if (days < 30) return relative.format(-days, 'day');
  return formatDay(time);
}

function formatDay(date: Date): string {
  return date.toLocaleDateString(undefined, { dateStyle: 'medium' });
}

function formatMonth(date: Date): string {
  return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

// The form for importing a dataset again from where it came from, if this instance offers one
export function getImportFormHref(source: SourceInfo, links: DashboardLinks): string | undefined {
  return (
    links.forms?.[source.method] ??
    (getSourceType(source) === 'provider' ? links.provider : undefined)
  );
}

/**
 * The status notes and hints to show the user, status notes first, leaving out dismissed ones.
 * `shls` is undefined when the user's summaries couldn't be loaded: then nothing is said that
 * depends on them.
 */
export function buildDashboardNotices(input: {
  now: Date;
  shls: SHLAdminParams[] | undefined;
  sources: SourceInfo[];
  links: DashboardLinks;
  dismissed: Set<string>;
}): DashboardNotice[] {
  const { now, shls, sources, links, dismissed } = input;
  const notices: DashboardNotice[] = [];

  // Status notes: summaries expiring soon or recently expired
  shls?.forEach((shl, index) => {
    if (shl.active === false) return;
    const status = getShlExpiryStatus(shl, now);
    const label = getShlLabel(shl, index);
    const expiresAt = new Date((shl.exp ?? 0) * 1000);
    const action = { label: 'Manage', href: `/view/${shl.id}` };
    if (status === 'expiring') {
      notices.push({
        id: `shl-expiring:${shl.id}:${shl.exp}`,
        kind: 'status',
        color: 'warning',
        icon: 'hourglass-split',
        message: `“${label}” expires on ${formatDay(expiresAt)}.`,
        action
      });
    } else if (
      status === 'expired' &&
      now.getTime() - expiresAt.getTime() <= RECENTLY_EXPIRED_DAYS * DAY_MS
    ) {
      notices.push({
        id: `shl-expired:${shl.id}:${shl.exp}`,
        kind: 'status',
        color: 'secondary',
        icon: 'calendar-x',
        message: `“${label}” expired on ${formatDay(expiresAt)}.`,
        action
      });
    }
  });

  // Status notes: records from providers that haven't been updated in a while
  for (const source of sources) {
    if (!isProviderCollection(source) || !source.lastUpdated) continue;
    const lastUpdated = new Date(source.lastUpdated);
    if (isNaN(lastUpdated.getTime())) continue;
    if (now.getTime() - lastUpdated.getTime() <= STALE_SOURCE_DAYS * DAY_MS) continue;
    const href = getImportFormHref(source, links);
    notices.push({
      id: `stale-source:${source.source}:${source.lastUpdated}`,
      kind: 'status',
      color: 'info',
      icon: 'clock-history',
      message: `Your records from ${source.sourceName} were last updated ${formatMonth(lastUpdated)} and may be out of date.`,
      ...(href ? { action: { label: 'Review', href } } : {})
    });
  }

  /** Hints (kind 'hint', color 'primary', icon 'lightbulb') go here, after the status notes. There
   * are none for now: the setup steps they suggested are already offered by the dashboard cards.
   * Example:
   * if (links.provider && !hasSourceType(sources, 'provider')) {
   *  notices.push({
   *   id: 'hint:add-provider',
   *   kind: 'hint',
   *   color: 'primary',
   *   icon: 'lightbulb',
   *   message: 'Bring in your records by connecting to your healthcare provider.',
   *   action: { label: 'Add provider data', href: links.provider }
   *  });
   * }
   */

  return notices.filter((notice) => !dismissed.has(notice.id));
}
