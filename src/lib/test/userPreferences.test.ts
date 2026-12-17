import { beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import {
  DISMISSAL_MAX_AGE_MS,
  LocalStoragePreferencesBackend,
  PREFERENCES_VERSION,
  createUserPreferences,
  defaultPreferences,
  parsePreferences,
  type FieldParsers,
  type PreferencesBackend,
  type UserPreferences
} from '$lib/stores/userPreferences';

const NOW = new Date('2026-06-15T12:00:00Z').getTime();
const clock = () => NOW;

function saved(dismissedNotices: Record<string, number>): UserPreferences {
  return { v: PREFERENCES_VERSION, dismissedNotices };
}

// Storage whose every call fails, as when the browser blocks storage
const brokenStorage = {
  getItem() { throw new Error('blocked'); },
  setItem() { throw new Error('blocked'); },
  removeItem() { throw new Error('blocked'); },
  clear() { throw new Error('blocked'); },
  key() { return null; },
  length: 0
} as Storage;

beforeEach(() => {
  localStorage.clear();
});

describe('parsePreferences', () => {
  it('keeps valid dismissals', () => {
    expect(parsePreferences(saved({ a: NOW - 1000 }), NOW)).toEqual(saved({ a: NOW - 1000 }));
  });

  it('drops dismissals older than the maximum age', () => {
    const result = parsePreferences(
      saved({ old: NOW - DISMISSAL_MAX_AGE_MS - 1, recent: NOW - DISMISSAL_MAX_AGE_MS }),
      NOW
    );
    expect(result).toEqual(saved({ recent: NOW - DISMISSAL_MAX_AGE_MS }));
  });

  it('drops dismissals that are not timestamps', () => {
    const raw = { v: PREFERENCES_VERSION, dismissedNotices: { a: 'yesterday', b: null, c: NaN, d: NOW } };
    expect(parsePreferences(raw, NOW)).toEqual(saved({ d: NOW }));
  });

  it('fills in missing dismissals', () => {
    expect(parsePreferences({ v: PREFERENCES_VERSION }, NOW)).toEqual(saved({}));
  });

  it('rejects data that is not a preferences record of this version', () => {
    expect(parsePreferences(null, NOW)).toBeNull();
    expect(parsePreferences('text', NOW)).toBeNull();
    expect(parsePreferences([], NOW)).toBeNull();
    expect(parsePreferences({ dismissedNotices: {} }, NOW)).toBeNull();
    expect(parsePreferences({ v: 99, dismissedNotices: {} }, NOW)).toBeNull();
  });

  it('returns only the fields it knows about', () => {
    const raw = { ...saved({ a: NOW }), addedByNewerVersion: { anything: true } };
    expect(parsePreferences(raw, NOW)).toEqual(saved({ a: NOW }));
  });

  it('falls back to defaults for malformed fields', () => {
    expect(parsePreferences({ v: PREFERENCES_VERSION, dismissedNotices: ['a'] }, NOW)).toEqual(
      defaultPreferences()
    );
  });
});

describe('FieldParsers', () => {
  it('requires a check for every field of the preferences type', () => {
    // Checked by the type checker (npm run check), not at run time: a field added to the
    // preferences type without a check is a compile error. If this stops being an error, the
    // @ts-expect-error below fails the check.
    interface WithNewField extends UserPreferences {
      onboardingComplete: boolean;
    }
    // @ts-expect-error onboardingComplete has no check
    const missingCheck: FieldParsers<WithNewField> = {
      dismissedNotices: () => ({})
    };
    const complete: FieldParsers<WithNewField> = {
      dismissedNotices: () => ({}),
      onboardingComplete: (saved) => saved === true
    };
    expect(Object.keys(missingCheck)).toEqual(['dismissedNotices']);
    expect(Object.keys(complete)).toEqual(['dismissedNotices', 'onboardingComplete']);
  });
});

describe('LocalStoragePreferencesBackend', () => {
  it('saves and loads each user under their own key', async () => {
    const backend = new LocalStoragePreferencesBackend(undefined, clock);
    await backend.save('user-a', saved({ a: NOW }));
    await backend.save('user-b', saved({ b: NOW }));

    expect(localStorage.getItem('shl-ips:prefs:user-a')).not.toBeNull();
    expect(await backend.load('user-a')).toEqual(saved({ a: NOW }));
    expect(await backend.load('user-b')).toEqual(saved({ b: NOW }));
  });

  it('loads nothing for a user with no saved preferences', async () => {
    expect(await new LocalStoragePreferencesBackend(undefined, clock).load('nobody')).toBeNull();
  });

  it('loads nothing when the saved value is malformed', async () => {
    localStorage.setItem('shl-ips:prefs:user-a', '{not json');
    expect(await new LocalStoragePreferencesBackend(undefined, clock).load('user-a')).toBeNull();
  });

  it('prunes old dismissals when loading', async () => {
    localStorage.setItem(
      'shl-ips:prefs:user-a',
      JSON.stringify(saved({ old: NOW - DISMISSAL_MAX_AGE_MS - 1, recent: NOW }))
    );
    expect(await new LocalStoragePreferencesBackend(undefined, clock).load('user-a')).toEqual(
      saved({ recent: NOW })
    );
  });

  it('keeps stored fields it does not know about when saving', async () => {
    localStorage.setItem(
      'shl-ips:prefs:user-a',
      JSON.stringify({ ...saved({ old: NOW }), addedByNewerVersion: { theme: 'dark' } })
    );
    const backend = new LocalStoragePreferencesBackend(undefined, clock);
    await backend.save('user-a', saved({ new: NOW }));

    expect(JSON.parse(localStorage.getItem('shl-ips:prefs:user-a')!)).toEqual({
      ...saved({ new: NOW }),
      addedByNewerVersion: { theme: 'dark' }
    });
  });

  it('replaces a stored record of an older version rather than merging into it', async () => {
    localStorage.setItem(
      'shl-ips:prefs:user-a',
      JSON.stringify({ v: PREFERENCES_VERSION - 1, dismissedNotices: { old: NOW }, other: 1 })
    );
    await new LocalStoragePreferencesBackend(undefined, clock).save('user-a', saved({ new: NOW }));

    expect(JSON.parse(localStorage.getItem('shl-ips:prefs:user-a')!)).toEqual(saved({ new: NOW }));
  });

  it('replaces a stored record without a usable version', async () => {
    localStorage.setItem('shl-ips:prefs:user-a', JSON.stringify({ v: '2', dismissedNotices: {} }));
    await new LocalStoragePreferencesBackend(undefined, clock).save('user-a', saved({ new: NOW }));

    expect(JSON.parse(localStorage.getItem('shl-ips:prefs:user-a')!)).toEqual(saved({ new: NOW }));
  });

  it('leaves a record saved by a newer version untouched', async () => {
    const newer = JSON.stringify({ v: PREFERENCES_VERSION + 1, dismissals: [{ id: 'hint:a' }] });
    localStorage.setItem('shl-ips:prefs:user-a', newer);
    const backend = new LocalStoragePreferencesBackend(undefined, clock);

    expect(await backend.load('user-a')).toBeNull();
    await backend.save('user-a', saved({ new: NOW }));
    expect(localStorage.getItem('shl-ips:prefs:user-a')).toBe(newer);
  });

  it('replaces a stored value that cannot be parsed', async () => {
    localStorage.setItem('shl-ips:prefs:user-a', '{not json');
    await new LocalStoragePreferencesBackend(undefined, clock).save('user-a', saved({ new: NOW }));

    expect(JSON.parse(localStorage.getItem('shl-ips:prefs:user-a')!)).toEqual(saved({ new: NOW }));
  });

  it('does not throw when storage is unavailable', async () => {
    const backend = new LocalStoragePreferencesBackend(brokenStorage, clock);
    await expect(backend.save('user-a', saved({ a: NOW }))).resolves.toBeUndefined();
    await expect(backend.load('user-a')).resolves.toBeNull();
  });
});

describe('createUserPreferences', () => {
  it('starts with no dismissals and not loaded', () => {
    const prefs = createUserPreferences(new LocalStoragePreferencesBackend(undefined, clock), clock);
    expect(get(prefs.dismissedNotices).size).toBe(0);
    expect(get(prefs.loaded)).toBe(false);
  });

  it("loads the user's saved dismissals", async () => {
    localStorage.setItem('shl-ips:prefs:user-a', JSON.stringify(saved({ 'hint:a': NOW })));
    const prefs = createUserPreferences(new LocalStoragePreferencesBackend(undefined, clock), clock);

    await prefs.setUser('user-a');

    expect(get(prefs.loaded)).toBe(true);
    expect([...get(prefs.dismissedNotices)]).toEqual(['hint:a']);
  });

  it('remembers a dismissal across page loads', async () => {
    const first = createUserPreferences(new LocalStoragePreferencesBackend(undefined, clock), clock);
    await first.setUser('user-a');
    await first.dismissNotice('hint:a');
    expect(get(first.dismissedNotices).has('hint:a')).toBe(true);
    expect(get(first).dismissedNotices['hint:a']).toBe(NOW);

    const second = createUserPreferences(new LocalStoragePreferencesBackend(undefined, clock), clock);
    await second.setUser('user-a');
    expect(get(second.dismissedNotices).has('hint:a')).toBe(true);
  });

  it('can bring a dismissed notice back', async () => {
    const prefs = createUserPreferences(new LocalStoragePreferencesBackend(undefined, clock), clock);
    await prefs.setUser('user-a');
    await prefs.dismissNotice('hint:a');
    await prefs.dismissNotice('hint:b');
    await prefs.undismissNotice('hint:a');

    expect([...get(prefs.dismissedNotices)]).toEqual(['hint:b']);
    const reloaded = createUserPreferences(new LocalStoragePreferencesBackend(undefined, clock), clock);
    await reloaded.setUser('user-a');
    expect([...get(reloaded.dismissedNotices)]).toEqual(['hint:b']);
  });

  it('keeps unknown stored fields through a load, dismissal and save', async () => {
    localStorage.setItem(
      'shl-ips:prefs:user-a',
      JSON.stringify({ ...saved({}), addedByNewerVersion: { theme: 'dark' } })
    );
    const prefs = createUserPreferences(new LocalStoragePreferencesBackend(undefined, clock), clock);
    await prefs.setUser('user-a');
    expect(get(prefs)).toEqual(saved({}));

    await prefs.dismissNotice('hint:a');
    expect(JSON.parse(localStorage.getItem('shl-ips:prefs:user-a')!)).toEqual({
      ...saved({ 'hint:a': NOW }),
      addedByNewerVersion: { theme: 'dark' }
    });
  });

  it("keeps each user's dismissals separate", async () => {
    const prefs = createUserPreferences(new LocalStoragePreferencesBackend(undefined, clock), clock);
    await prefs.setUser('user-a');
    await prefs.dismissNotice('hint:a');

    await prefs.setUser('user-b');
    expect(get(prefs.dismissedNotices).size).toBe(0);

    await prefs.setUser('user-a');
    expect(get(prefs.dismissedNotices).has('hint:a')).toBe(true);
  });

  it('clears the preferences when the user is cleared', async () => {
    const prefs = createUserPreferences(new LocalStoragePreferencesBackend(undefined, clock), clock);
    await prefs.setUser('user-a');
    await prefs.dismissNotice('hint:a');

    await prefs.setUser('');
    expect(get(prefs.dismissedNotices).size).toBe(0);
    expect(get(prefs.loaded)).toBe(false);
  });

  it('ignores dismissals before a user is set', async () => {
    const prefs = createUserPreferences(new LocalStoragePreferencesBackend(undefined, clock), clock);
    await prefs.dismissNotice('hint:a');
    expect(get(prefs.dismissedNotices).size).toBe(0);
    expect(localStorage.length).toBe(0);
  });

  it('keeps dismissals in memory when a newer version owns the stored record', async () => {
    const newer = JSON.stringify({ v: PREFERENCES_VERSION + 1 });
    localStorage.setItem('shl-ips:prefs:user-a', newer);
    const prefs = createUserPreferences(new LocalStoragePreferencesBackend(undefined, clock), clock);
    await prefs.setUser('user-a');

    await prefs.dismissNotice('hint:a');
    expect(get(prefs.dismissedNotices).has('hint:a')).toBe(true);
    expect(localStorage.getItem('shl-ips:prefs:user-a')).toBe(newer);
  });

  it('keeps dismissals in memory when storage is unavailable', async () => {
    const prefs = createUserPreferences(new LocalStoragePreferencesBackend(brokenStorage, clock), clock);
    await prefs.setUser('user-a');
    expect(get(prefs.loaded)).toBe(true);

    await prefs.dismissNotice('hint:a');
    expect(get(prefs.dismissedNotices).has('hint:a')).toBe(true);
  });

  it('applies a dismissal made while loading on top of the saved preferences', async () => {
    let finishLoad: (value: UserPreferences | null) => void = () => {};
    const saves: UserPreferences[] = [];
    const backend: PreferencesBackend = {
      load: () => new Promise((resolve) => (finishLoad = resolve)),
      save: async (_userId, prefs) => {
        saves.push(prefs);
      }
    };
    const prefs = createUserPreferences(backend, clock);

    const loading = prefs.setUser('user-a');
    const dismissing = prefs.dismissNotice('hint:new');
    finishLoad(saved({ 'hint:old': NOW }));
    await Promise.all([loading, dismissing]);

    expect([...get(prefs.dismissedNotices)].sort()).toEqual(['hint:new', 'hint:old']);
    expect(Object.keys(saves[0].dismissedNotices).sort()).toEqual(['hint:new', 'hint:old']);
  });

  it("does not let a slow load show one user another user's preferences", async () => {
    const pending: Record<string, (value: UserPreferences | null) => void> = {};
    const backend: PreferencesBackend = {
      load: (userId) => new Promise((resolve) => (pending[userId] = resolve)),
      save: async () => {}
    };
    const prefs = createUserPreferences(backend, clock);

    const loadingA = prefs.setUser('user-a');
    const loadingB = prefs.setUser('user-b');
    pending['user-b'](saved({ 'hint:b': NOW }));
    pending['user-a'](saved({ 'hint:a': NOW }));
    await Promise.all([loadingA, loadingB]);

    expect([...get(prefs.dismissedNotices)]).toEqual(['hint:b']);
  });

  it('carries on with the defaults when loading fails', async () => {
    const backend: PreferencesBackend = {
      load: async () => {
        throw new Error('offline');
      },
      save: async () => {}
    };
    const prefs = createUserPreferences(backend, clock);
    await prefs.setUser('user-a');

    expect(get(prefs.loaded)).toBe(true);
    expect(get(prefs.dismissedNotices).size).toBe(0);
  });
});
