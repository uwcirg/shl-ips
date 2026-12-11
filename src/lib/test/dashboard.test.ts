import { describe, expect, it } from 'vitest';
import { CATEGORIES, METHODS } from '$lib/config/tags';
import type { ActivityEntry, SHLAdminParams } from '$lib/utils/types';
import {
  EXPIRING_SOON_DAYS,
  RECENTLY_EXPIRED_DAYS,
  STALE_SOURCE_DAYS,
  buildDashboardNotices,
  describeImport,
  describeShlExpiry,
  formatTimeAgo,
  getDashboardActivity,
  getDashboardLinks,
  getGreeting,
  getImportFormHref,
  getRecentImports,
  getRecentShls,
  getShlExpiryStatus,
  getShlLabel,
  getSourceType,
  hasSourceType,
  isActiveShl,
  type DashboardLinks,
  type SourceInfo
} from '$lib/utils/dashboard';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-15T12:00:00Z');

function daysFromNow(days: number): Date {
  return new Date(NOW.getTime() + days * DAY_MS);
}

// Expiration in epoch seconds, as the SHL server stores it
function expIn(days: number): number {
  return daysFromNow(days).getTime() / 1000;
}

function makeShl(overrides: Partial<SHLAdminParams> = {}): SHLAdminParams {
  return {
    id: 'shl-1',
    url: 'https://example.org/shl-1',
    managementToken: 'token',
    key: 'key',
    files: [],
    ...overrides
  };
}

function makeSource(overrides: Partial<SourceInfo> = {}): SourceInfo {
  return {
    category: CATEGORIES.PROVIDER_HEALTH_RECORD,
    method: METHODS.PROVIDER_HEALTH_RECORD_SOF,
    source: 'https://fhir.danville.example/r4',
    sourceName: 'Danville Medical Center',
    lastUpdated: daysFromNow(-10).toISOString(),
    ...overrides
  };
}

const providerSource = makeSource();
const insuranceSource = makeSource({
  method: METHODS.PROVIDER_HEALTH_RECORD_CARINBB,
  source: 'https://fhir.healthplan.example/r4',
  sourceName: 'Example Health Plan'
});
const adSearchSource = makeSource({
  category: CATEGORIES.ADVANCE_DIRECTIVES,
  method: METHODS.ADVANCE_DIRECTIVES_SEARCH,
  source: 'https://ad.example/fhir',
  sourceName: 'AD Registry'
});
const polstSource = makeSource({
  category: CATEGORIES.ADVANCE_DIRECTIVES,
  method: METHODS.ADVANCE_DIRECTIVES_CREATE_POLST,
  source: 'polst-form',
  sourceName: 'My POLST'
});
const storySource = makeSource({
  category: CATEGORIES.PATIENT_STORY,
  method: METHODS.PATIENT_STORY_FORM,
  source: 'patient-story-form',
  sourceName: 'My Story'
});
const urlSource = makeSource({
  method: METHODS.PROVIDER_HEALTH_RECORD_URL,
  source: 'https://fhir.other.example',
  sourceName: 'https://fhir.other.example'
});

const ALL_LINKS: DashboardLinks = {
  provider: '/data/add/provider-health-record/provider-health-record-sof',
  story: '/data#patient-story',
  share: '/share',
  forms: {
    [METHODS.PROVIDER_HEALTH_RECORD_SOF]: '/data/add/provider-health-record/provider-health-record-sof',
    [METHODS.PROVIDER_HEALTH_RECORD_CARINBB]: '/data/add/provider-health-record/provider-health-record-carinbb'
  }
};

// Leaving out `shls` means the user has none; passing `shls: undefined` means they couldn't be loaded
function notices(input: {
  shls?: SHLAdminParams[];
  sources?: SourceInfo[];
  links?: DashboardLinks;
  dismissed?: string[];
}) {
  return buildDashboardNotices({
    now: NOW,
    shls: 'shls' in input ? input.shls : [],
    sources: input.sources ?? [],
    links: input.links ?? ALL_LINKS,
    dismissed: new Set(input.dismissed ?? [])
  });
}

function ids(list: { id: string }[]): string[] {
  return list.map((notice) => notice.id);
}

describe('getGreeting', () => {
  it.each([
    [0, 'Good evening'],
    [4, 'Good evening'],
    [5, 'Good morning'],
    [11, 'Good morning'],
    [12, 'Good afternoon'],
    [16, 'Good afternoon'],
    [17, 'Good evening'],
    [23, 'Good evening']
  ])('hour %i gives "%s"', (hour, greeting) => {
    expect(getGreeting(hour)).toBe(greeting);
  });
});

describe('getSourceType', () => {
  it.each([
    [METHODS.PROVIDER_HEALTH_RECORD_SOF, 'provider'],
    [METHODS.PROVIDER_HEALTH_RECORD_SOF_SEARCH, 'provider'],
    [METHODS.PROVIDER_HEALTH_RECORD_TEFCA, 'provider'],
    [METHODS.PROVIDER_HEALTH_RECORD_CARINBB, 'insurance'],
    [METHODS.PROVIDER_HEALTH_RECORD_URL, 'other'],
    [METHODS.PROVIDER_HEALTH_RECORD_FILE, 'other']
  ])('classes %s as %s', (method, type) => {
    expect(getSourceType(makeSource({ method }))).toBe(type);
  });

  it('classes advance directive search and created POLSTs as care planning', () => {
    expect(getSourceType(adSearchSource)).toBe('care-planning');
    expect(getSourceType(polstSource)).toBe('care-planning');
  });

  it('classes patient-authored forms as personal notes', () => {
    expect(getSourceType(storySource)).toBe('personal-notes');
    expect(
      getSourceType(
        makeSource({ category: CATEGORIES.ABOUT_ME, method: METHODS.PATIENT_DEMOGRAPHICS })
      )
    ).toBe('personal-notes');
    expect(
      getSourceType(
        makeSource({
          category: CATEGORIES.OCCUPATIONAL_DATA_FOR_HEALTH,
          method: METHODS.OCCUPATIONAL_DATA_FOR_HEALTH_FORM
        })
      )
    ).toBe('personal-notes');
  });

  it('does not count a created POLST as personal notes', () => {
    expect(hasSourceType([polstSource], 'personal-notes')).toBe(false);
  });
});

describe('getRecentImports', () => {
  const older = makeSource({
    source: 'https://bayside.example',
    sourceName: 'Bayside Clinic',
    lastUpdated: daysFromNow(-40).toISOString()
  });
  const newest = { ...insuranceSource, lastUpdated: daysFromNow(-1).toISOString() };

  it('lists the newest imports first, up to the number asked for', () => {
    expect(getRecentImports([older, providerSource, newest], 2)).toEqual([newest, providerSource]);
  });

  it("leaves out data the user wrote themselves", () => {
    const recentStory = { ...storySource, lastUpdated: daysFromNow(0).toISOString() };
    const recentPolst = { ...polstSource, lastUpdated: daysFromNow(0).toISOString() };
    expect(getRecentImports([recentStory, recentPolst, providerSource, urlSource, adSearchSource], 3)).toEqual([
      providerSource,
      urlSource,
      adSearchSource
    ]);
  });

  it('puts imports without a known date last', () => {
    const undated = makeSource({ source: 'https://undated.example', lastUpdated: undefined });
    const badDate = makeSource({ source: 'https://bad.example', lastUpdated: 'not a date' });
    expect(getRecentImports([undated, badDate, older], 3)).toEqual([older, undated, badDate]);
  });

  it('keeps extra fields given with each source', () => {
    const withExtra = { ...providerSource, extra: 1 };
    expect(getRecentImports([withExtra], 1)[0].extra).toBe(1);
  });
});

describe('describeImport', () => {
  it('gives the import date and number of records', () => {
    const date = daysFromNow(-10);
    const day = date.toLocaleDateString(undefined, { dateStyle: 'medium' });
    expect(describeImport(date.toISOString(), 42)).toBe(`${day} · 42 records`);
  });

  it('says "record" for one record', () => {
    expect(describeImport(undefined, 1)).toBe('1 record');
  });

  it('gives just the number of records without a known date', () => {
    expect(describeImport(undefined, 0)).toBe('0 records');
    expect(describeImport('not a date', 3)).toBe('3 records');
  });

  it('gives just the date without a number of records', () => {
    const date = daysFromNow(-10);
    const day = date.toLocaleDateString(undefined, { dateStyle: 'medium' });
    expect(describeImport(date.toISOString())).toBe(day);
  });

  it('is empty with neither', () => {
    expect(describeImport(undefined)).toBe('');
  });
});

describe('getImportFormHref', () => {
  it("links to the form for the dataset's method", () => {
    expect(getImportFormHref(insuranceSource, ALL_LINKS)).toBe(
      ALL_LINKS.forms![METHODS.PROVIDER_HEALTH_RECORD_CARINBB]
    );
  });

  it('falls back to the provider form for provider imports', () => {
    const search = makeSource({ method: METHODS.PROVIDER_HEALTH_RECORD_SOF_SEARCH });
    expect(getImportFormHref(search, ALL_LINKS)).toBe(ALL_LINKS.provider);
  });

  it('gives nothing when there is no form for it', () => {
    expect(getImportFormHref(urlSource, ALL_LINKS)).toBeUndefined();
  });
});

describe('summary state', () => {
  it('treats a summary without an expiration as active', () => {
    const shl = makeShl();
    expect(getShlExpiryStatus(shl, NOW)).toBe('none');
    expect(isActiveShl(shl, NOW)).toBe(true);
  });

  it('treats a summary expiring far in the future as active', () => {
    const shl = makeShl({ exp: expIn(60) });
    expect(getShlExpiryStatus(shl, NOW)).toBe('active');
    expect(isActiveShl(shl, NOW)).toBe(true);
  });

  it('treats a summary expiring within the window as expiring but active', () => {
    const shl = makeShl({ exp: expIn(EXPIRING_SOON_DAYS) });
    expect(getShlExpiryStatus(shl, NOW)).toBe('expiring');
    expect(isActiveShl(shl, NOW)).toBe(true);
  });

  it('treats a summary past its expiration as expired and inactive', () => {
    const shl = makeShl({ exp: expIn(-1) });
    expect(getShlExpiryStatus(shl, NOW)).toBe('expired');
    expect(isActiveShl(shl, NOW)).toBe(false);
  });

  it('treats a summary the server reports as inactive as inactive', () => {
    expect(isActiveShl(makeShl({ active: false }), NOW)).toBe(false);
  });

  it('falls back to a numbered label', () => {
    expect(getShlLabel(makeShl({ label: 'For Dr. Lee' }), 0)).toBe('For Dr. Lee');
    expect(getShlLabel(makeShl(), 2)).toBe('Summary 3');
  });
});

describe('describeShlExpiry', () => {
  const day = (days: number) => daysFromNow(days).toLocaleDateString(undefined, { dateStyle: 'medium' });

  it('describes a summary without an expiration', () => {
    expect(describeShlExpiry(makeShl(), NOW)).toEqual({ status: 'none', text: 'No expiration' });
  });

  it('gives the expiration date of an active summary', () => {
    expect(describeShlExpiry(makeShl({ exp: expIn(30) }), NOW)).toEqual({
      status: 'active',
      text: `Expires ${day(30)}`
    });
  });

  it('marks a summary expiring soon', () => {
    expect(describeShlExpiry(makeShl({ exp: expIn(EXPIRING_SOON_DAYS - 1) }), NOW)).toEqual({
      status: 'expiring',
      text: `Expires ${day(EXPIRING_SOON_DAYS - 1)}`
    });
  });

  it('says when an expired summary expired', () => {
    expect(describeShlExpiry(makeShl({ exp: expIn(-2) }), NOW)).toEqual({
      status: 'expired',
      text: `Expired ${day(-2)}`
    });
  });

  it('marks a deactivated summary as inactive, still giving its expiration', () => {
    expect(describeShlExpiry(makeShl({ active: false, exp: expIn(30) }), NOW)).toEqual({
      status: 'inactive',
      text: `Inactive · Expires ${day(30)}`
    });
    expect(describeShlExpiry(makeShl({ active: false, exp: expIn(-2) }), NOW)).toEqual({
      status: 'inactive',
      text: `Inactive · Expired ${day(-2)}`
    });
    expect(describeShlExpiry(makeShl({ active: false }), NOW)).toEqual({
      status: 'inactive',
      text: 'Inactive · No expiration'
    });
  });
});

describe('getRecentShls', () => {
  it('orders by the newest file added, newest first', () => {
    const older = makeShl({ id: 'a', files: [{ contentType: 'x', contentHash: '1', added: '2026-01-01T00:00:00Z' }] });
    const newer = makeShl({
      id: 'b',
      files: [
        { contentType: 'x', contentHash: '2', added: '2025-12-01T00:00:00Z' },
        { contentType: 'x', contentHash: '3', added: '2026-03-01T00:00:00Z' }
      ]
    });
    const result = getRecentShls([older, newer], 3);
    expect(result.map((r) => r.shl.id)).toEqual(['b', 'a']);
    expect(result.map((r) => r.index)).toEqual([1, 0]);
  });

  it('puts summaries without file dates after dated ones, later entries first', () => {
    const undatedFirst = makeShl({ id: 'a' });
    const dated = makeShl({ id: 'b', files: [{ contentType: 'x', contentHash: '1', added: '2026-01-01T00:00:00Z' }] });
    const undatedLast = makeShl({ id: 'c' });
    expect(getRecentShls([undatedFirst, dated, undatedLast], 3).map((r) => r.shl.id)).toEqual([
      'b',
      'c',
      'a'
    ]);
  });

  it('returns at most the requested number', () => {
    const shls = [makeShl({ id: 'a' }), makeShl({ id: 'b' }), makeShl({ id: 'c' }), makeShl({ id: 'd' })];
    expect(getRecentShls(shls, 3).map((r) => r.shl.id)).toEqual(['d', 'c', 'b']);
  });
});

describe('buildDashboardNotices: summaries', () => {
  const setUpSources = [providerSource, storySource];

  it('notes a summary that expires soon', () => {
    const shl = makeShl({ label: 'For Dr. Lee', exp: expIn(3) });
    const [notice] = notices({ shls: [shl], sources: setUpSources });
    const expected = daysFromNow(3).toLocaleDateString(undefined, { dateStyle: 'medium' });
    expect(notice).toMatchObject({
      id: `shl-expiring:shl-1:${shl.exp}`,
      kind: 'status',
      color: 'warning',
      message: `“For Dr. Lee” expires on ${expected}.`,
      action: { label: 'Manage', href: '/view/shl-1' }
    });
  });

  it('notes a summary that expired recently', () => {
    const shl = makeShl({ exp: expIn(-5) });
    expect(ids(notices({ shls: [shl], sources: setUpSources }))).toEqual([
      `shl-expired:shl-1:${shl.exp}`
    ]);
  });

  it('says nothing about a summary that expired long ago', () => {
    const shl = makeShl({ exp: expIn(-(RECENTLY_EXPIRED_DAYS + 1)) });
    expect(notices({ shls: [shl], sources: setUpSources })).toEqual([]);
  });

  it('says nothing about a summary expiring far in the future or not at all', () => {
    const shls = [makeShl({ id: 'a', exp: expIn(EXPIRING_SOON_DAYS + 1) }), makeShl({ id: 'b' })];
    expect(notices({ shls, sources: setUpSources })).toEqual([]);
  });

  it('says nothing about a summary the server reports as inactive', () => {
    const shl = makeShl({ exp: expIn(3), active: false });
    expect(notices({ shls: [shl], sources: setUpSources })).toEqual([]);
  });

  it('uses the numbered label for an unlabeled summary', () => {
    const shls = [makeShl({ id: 'a' }), makeShl({ id: 'b', exp: expIn(2) })];
    expect(notices({ shls, sources: setUpSources })[0].message).toMatch(/^“Summary 2” expires on/);
  });

  it('says nothing about summaries when they could not be loaded', () => {
    expect(notices({ shls: undefined, sources: setUpSources })).toEqual([]);
  });

  it('shows a dismissed note again once the expiration changes', () => {
    const shl = makeShl({ exp: expIn(3) });
    const dismissed = [`shl-expiring:shl-1:${shl.exp}`];
    expect(notices({ shls: [shl], sources: setUpSources, dismissed })).toEqual([]);

    const extended = { ...shl, exp: expIn(5) };
    expect(ids(notices({ shls: [extended], sources: setUpSources, dismissed }))).toEqual([
      `shl-expiring:shl-1:${extended.exp}`
    ]);
  });
});

describe('buildDashboardNotices: out-of-date records', () => {
  const shls = [makeShl()];

  it('notes provider records older than the threshold', () => {
    const lastUpdated = daysFromNow(-(STALE_SOURCE_DAYS + 1)).toISOString();
    const stale = makeSource({ lastUpdated });
    const [notice] = notices({ shls, sources: [stale, storySource] });
    const month = new Date(lastUpdated).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    expect(notice).toMatchObject({
      id: `stale-source:${stale.source}:${lastUpdated}`,
      kind: 'status',
      color: 'info',
      message: `Your records from Danville Medical Center were last updated ${month} and may be out of date.`,
      action: { label: 'Review', href: ALL_LINKS.forms![METHODS.PROVIDER_HEALTH_RECORD_SOF] }
    });
  });

  it('says nothing about recently updated provider records', () => {
    expect(notices({ shls, sources: [providerSource, storySource] })).toEqual([]);
  });

  it('notes stale insurance data with a link to the insurance form', () => {
    const stale = { ...insuranceSource, lastUpdated: daysFromNow(-200).toISOString() };
    const result = notices({ shls, sources: [providerSource, storySource, stale] });
    expect(result[0].action?.href).toBe(ALL_LINKS.forms![METHODS.PROVIDER_HEALTH_RECORD_CARINBB]);
  });

  it('links a provider found by search to the provider form', () => {
    const stale = makeSource({
      method: METHODS.PROVIDER_HEALTH_RECORD_SOF_SEARCH,
      lastUpdated: daysFromNow(-200).toISOString()
    });
    expect(notices({ shls, sources: [stale, storySource] })[0].action?.href).toBe(ALL_LINKS.provider);
  });

  it('shows the note without an action when no form for the source is available', () => {
    const stale = makeSource({
      method: METHODS.PROVIDER_HEALTH_RECORD_TEFCA,
      lastUpdated: daysFromNow(-200).toISOString()
    });
    const [notice] = notices({ shls, sources: [stale, storySource], links: { story: ALL_LINKS.story } });
    expect(notice.id).toMatch(/^stale-source:/);
    expect(notice.action).toBeUndefined();
  });

  it('never marks patient-authored data or other imports as out of date', () => {
    const old = daysFromNow(-400).toISOString();
    const sources = [
      providerSource,
      { ...storySource, lastUpdated: old },
      { ...polstSource, lastUpdated: old },
      { ...urlSource, lastUpdated: old }
    ];
    expect(notices({ shls, sources })).toEqual([]);
  });

  it('ignores a source without a usable last-updated time', () => {
    const sources = [
      makeSource({ lastUpdated: undefined }),
      makeSource({ source: 'b', lastUpdated: 'not a date' }),
      storySource
    ];
    expect(notices({ shls, sources })).toEqual([]);
  });

  it('shows a dismissed note again after the source is re-imported', () => {
    const oldTime = daysFromNow(-200).toISOString();
    const stale = makeSource({ lastUpdated: oldTime });
    const dismissed = [`stale-source:${stale.source}:${oldTime}`];
    expect(notices({ shls, sources: [stale, storySource], dismissed })).toEqual([]);

    // Still stale, but imported again since the note was dismissed
    const newerTime = daysFromNow(-150).toISOString();
    expect(
      ids(notices({ shls, sources: [{ ...stale, lastUpdated: newerTime }, storySource], dismissed }))
    ).toEqual([`stale-source:${stale.source}:${newerTime}`]);
  });
});

describe('buildDashboardNotices: hints', () => {
  it('gives no setup hints, even to a new user', () => {
    expect(notices({})).toEqual([]);
  });
});

describe('getDashboardLinks', () => {
  const pages = {
    data: {
      sections: [
        {
          category: CATEGORIES.PROVIDER_HEALTH_RECORD,
          forms: [
            { method: METHODS.PROVIDER_HEALTH_RECORD_SOF },
            { method: METHODS.PROVIDER_HEALTH_RECORD_CARINBB, advanced: true }
          ]
        },
        { category: CATEGORIES.PATIENT_STORY, forms: [{ method: METHODS.PATIENT_STORY_FORM }] }
      ]
    },
    manage: {},
    share: {},
    summaries: {}
  };

  it('links to every configured page and form', () => {
    expect(getDashboardLinks(pages, true)).toEqual({
      provider: '/data/add/provider-health-record/provider-health-record-sof',
      insurance: '/data/add/provider-health-record/provider-health-record-carinbb',
      records: '/data/manage',
      addData: '/data',
      story: '/data#patient-story',
      share: '/share',
      summaries: '/summaries',
      forms: {
        [METHODS.PROVIDER_HEALTH_RECORD_SOF]: '/data/add/provider-health-record/provider-health-record-sof',
        [METHODS.PROVIDER_HEALTH_RECORD_CARINBB]: '/data/add/provider-health-record/provider-health-record-carinbb',
        [METHODS.PATIENT_STORY_FORM]: '/data/add/patient-story/patient-story-form'
      }
    });
  });

  it('leaves out advanced forms unless advanced features are shown', () => {
    const links = getDashboardLinks(pages, false);
    expect(links.insurance).toBeUndefined();
    expect(links.forms).not.toHaveProperty(METHODS.PROVIDER_HEALTH_RECORD_CARINBB);
    expect(links.provider).toBeDefined();
  });

  it('leaves out pages and forms the instance does not have', () => {
    expect(getDashboardLinks({}, true)).toEqual({
      provider: undefined,
      insurance: undefined,
      records: undefined,
      addData: undefined,
      story: undefined,
      share: undefined,
      summaries: undefined,
      forms: {}
    });
  });
});

describe('formatTimeAgo', () => {
  const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  const ago = (ms: number) => formatTimeAgo(new Date(NOW.getTime() - ms), NOW);

  it('says "just now" for under a minute', () => {
    expect(ago(30_000)).toBe('just now');
  });

  it('counts minutes, then hours, then days', () => {
    expect(ago(5 * 60_000)).toBe(relative.format(-5, 'minute'));
    expect(ago(3 * 60 * 60_000)).toBe(relative.format(-3, 'hour'));
    expect(ago(DAY_MS)).toBe(relative.format(-1, 'day'));
    expect(ago(12 * DAY_MS)).toBe(relative.format(-12, 'day'));
  });

  it('gives the date for anything a month or more ago', () => {
    expect(ago(45 * DAY_MS)).toBe(daysFromNow(-45).toLocaleDateString(undefined, { dateStyle: 'medium' }));
  });

  it('gives nothing for a time it cannot read', () => {
    expect(formatTimeAgo(new Date('not a date'), NOW)).toBe('');
  });
});

describe('getDashboardActivity', () => {
  const shls = [makeShl({ id: 'a', label: 'For Dr. Lee' }), makeShl({ id: 'b' })];
  const time = daysFromNow(-1).toISOString();

  function view(overrides: Partial<Extract<ActivityEntry, { kind: 'access' }>> = {}): ActivityEntry {
    return { kind: 'access', shlId: 'a', time, recipient: "Dr. Lee's office", isOwner: false, ...overrides };
  }
  function event(eventType: string, overrides: Partial<Extract<ActivityEntry, { kind: 'event' }>> = {}): ActivityEntry {
    return { kind: 'event', shlId: 'a', time, eventType, ...overrides };
  }

  it("describes a view of a summary by someone else, by the summary's label", () => {
    expect(getDashboardActivity([view()], shls, 3, NOW)).toEqual([
      {
        time,
        shlId: 'a',
        kind: 'access',
        icon: 'eye',
        text: "“For Dr. Lee” viewed by Dr. Lee's office",
        when: formatTimeAgo(new Date(time), NOW)
      }
    ]);
  });

  it('uses the numbered label for an unlabeled summary, and leaves out a missing viewer', () => {
    expect(getDashboardActivity([view({ shlId: 'b', recipient: '' })], shls, 3, NOW)[0].text).toBe(
      '“Summary 2” viewed'
    );
  });

  it("leaves out the owner's own views", () => {
    expect(getDashboardActivity([view({ isOwner: true })], shls, 3, NOW)).toEqual([]);
  });

  it('shows a summary expiring, but not changes the user may have made', () => {
    const entries = [
      event('updated_label'),
      event('file_added'),
      event('deactivated'),
      event('expired')
    ];
    const activity = getDashboardActivity(entries, shls, 3, NOW);
    expect(activity.map((a) => a.text)).toEqual(['“For Dr. Lee” expired']);
  });

  it('leaves out activity for summaries the user no longer has', () => {
    expect(getDashboardActivity([view({ shlId: 'deleted' })], shls, 3, NOW)).toEqual([]);
  });

  it('keeps the order given and stops at the count, counting only what is shown', () => {
    const entries = [
      view({ recipient: 'First' }),
      event('updated_label'),
      view({ recipient: 'Second' }),
      view({ recipient: 'Third' })
    ];
    expect(getDashboardActivity(entries, shls, 2, NOW).map((a) => a.text)).toEqual([
      '“For Dr. Lee” viewed by First',
      '“For Dr. Lee” viewed by Second'
    ]);
  });
});
