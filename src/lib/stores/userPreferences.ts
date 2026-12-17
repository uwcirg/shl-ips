/**
 * Per-user app state that should outlast a page view, such as which dashboard notices the
 * user has dismissed. It is kept separately for each signed-in user.
 *
 * Where the state is kept is up to a PreferencesBackend. For now that is the browser's
 * localStorage, so the state stays on this device; a backend that saves it on a server can
 * replace it later without changing the components that use the store.
 */
import { derived, writable, type Readable } from 'svelte/store';

// The layout of the saved record. Change it only when saved data can no longer be read the way
// it was written (a field renamed, or its meaning changed); data saved under another version
// is not loaded. Adding a field doesn't need a new version: see FIELD_PARSERS.
export const PREFERENCES_VERSION = 1;
// Dismissals older than this are dropped, so the record doesn't keep growing as notice ids
// for old summaries and imports pile up
export const DISMISSAL_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
export const PREFERENCES_STORAGE_PREFIX = 'shl-ips:prefs:';

export interface PreferencesBackend {
  // The user's saved preferences, or null when nothing (usable) has been saved
  load(userId: string): Promise<UserPreferences | null>;
  // Saves the given fields in full, keeping any other fields already stored for the user
  save(userId: string, preferences: UserPreferences): Promise<void>;
}

export interface UserPreferences {
  v: typeof PREFERENCES_VERSION;
  // Notice id → when it was dismissed (epoch ms)
  dismissedNotices: Record<string, number>;
}

/**
 * One check for each field of a preferences record. Each turns the saved value (which may be
 * missing or malformed) into a valid value for the field, falling back to the field's default.
 * The type requires a parser for every field in the UserPreferences type, so a field added
 * to UserPreferences won't compile until it has a check here.
 */
export type FieldParsers<P extends { v: unknown }> = {
  [K in Exclude<keyof P, 'v'>]-?: (saved: unknown, now: number) => P[K];
};

const FIELD_PARSERS: FieldParsers<UserPreferences> = {
  dismissedNotices: parseDismissedNotices
};

function parseDismissedNotices(saved: unknown, now: number): Record<string, number> {
  const dismissedNotices: Record<string, number> = {};
  if (!saved || typeof saved !== 'object') return dismissedNotices;
  for (const [id, dismissedAt] of Object.entries(saved)) {
    if (
      typeof dismissedAt === 'number' &&
      Number.isFinite(dismissedAt) &&
      now - dismissedAt <= DISMISSAL_MAX_AGE_MS
    ) {
      dismissedNotices[id] = dismissedAt;
    }
  }
  return dismissedNotices;
}

function buildPreferences(record: Record<string, unknown>, now: number): UserPreferences {
  const preferences: Record<string, unknown> = { v: PREFERENCES_VERSION };
  for (const [field, parse] of Object.entries(FIELD_PARSERS)) {
    preferences[field] = parse(record[field], now);
  }
  return preferences as unknown as UserPreferences;
}

export function defaultPreferences(): UserPreferences {
  return buildPreferences({}, Date.now());
}

/**
 * Checks saved data and turns it into preferences, keeping what is valid. Returns null when
 * the data isn't a preferences record of this version. Only the fields of UserPreferences are
 * returned; the backends keep any others in storage (see LocalStoragePreferencesBackend.save).
 */
export function parsePreferences(raw: unknown, now: number): UserPreferences | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.v !== PREFERENCES_VERSION) return null;
  return buildPreferences(record, now);
}

/**
 * Keeps each user's preferences in localStorage under their own key. Storage may be
 * unavailable (blocked by the browser, full, or private browsing): then nothing is loaded or
 * saved and the app carries on with the defaults.
 */
export class LocalStoragePreferencesBackend implements PreferencesBackend {
  constructor(
    private storageOverride?: Storage,
    private now: () => number = () => Date.now()
  ) {}

  private get storage(): Storage | undefined {
    try {
      // Reading window.localStorage itself throws in some browsers when storage is blocked
      return this.storageOverride ?? globalThis.localStorage;
    } catch {
      return undefined;
    }
  }

  static key(userId: string): string {
    return `${PREFERENCES_STORAGE_PREFIX}${userId}`;
  }

  async load(userId: string): Promise<UserPreferences | null> {
    try {
      const raw = this.storage?.getItem(LocalStoragePreferencesBackend.key(userId));
      if (!raw) return null;
      return parsePreferences(JSON.parse(raw), this.now());
    } catch {
      // Storage unavailable or the saved value can't be parsed
      return null;
    }
  }

  // What is currently stored for a user: a record of this version (to save over), a record of a
  // newer version (to leave alone), or nothing usable (to replace)
  private readStored(
    key: string
  ): { kind: 'current'; record: Record<string, unknown> } | { kind: 'newer' } | { kind: 'replaceable' } {
    try {
      const raw = this.storage?.getItem(key);
      const stored = raw ? JSON.parse(raw) : undefined;
      if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
        if (stored.v === PREFERENCES_VERSION) return { kind: 'current', record: stored };
        if (typeof stored.v === 'number' && stored.v > PREFERENCES_VERSION) return { kind: 'newer' };
      }
    } catch {
      // Unreadable; it is replaced
    }
    return { kind: 'replaceable' };
  }

  // Saves over the stored record rather than replacing it, so fields this version of the app
  // doesn't know about (e.g. ones written by a newer version, in another tab or after a rollback)
  // are kept. Fields it does know are always written in full.
  //
  // A record saved by a newer version of the app, in a layout this version can't read, is not
  // touched: the change is kept in memory only, until the page is reloaded with the newer app.
  async save(userId: string, preferences: UserPreferences): Promise<void> {
    const key = LocalStoragePreferencesBackend.key(userId);
    const stored = this.readStored(key);
    if (stored.kind === 'newer') return;
    const record = stored.kind === 'current' ? { ...stored.record, ...preferences } : preferences;
    try {
      this.storage?.setItem(key, JSON.stringify(record));
    } catch {
      // Storage unavailable or full; the change lasts only until the page is reloaded
    }
  }
}

export interface UserPreferencesStore extends Readable<UserPreferences> {
  // Switches to the given user's preferences and loads them. An empty id clears them.
  setUser(userId: string): Promise<void>;
  dismissNotice(id: string): Promise<void>;
  undismissNotice(id: string): Promise<void>;
  // The ids of the notices the user has dismissed
  dismissedNotices: Readable<Set<string>>;
  // Whether the current user's preferences have finished loading. Until then the store holds
  // the defaults, so anything that depends on them (such as hiding dismissed notices) should
  // wait for this.
  loaded: Readable<boolean>;
}

export function createUserPreferences(
  backend: PreferencesBackend = new LocalStoragePreferencesBackend(),
  now: () => number = () => Date.now()
): UserPreferencesStore {
  const preferences = writable<UserPreferences>(defaultPreferences());
  const loaded = writable(false);
  let currentUser = '';
  let current = defaultPreferences();
  preferences.subscribe((value) => (current = value));
  // The load of the current user's saved preferences
  let loading: Promise<void> = Promise.resolve();

  function setUser(userId: string) {
    if (userId === currentUser) return loading;
    currentUser = userId;
    preferences.set(defaultPreferences());
    loaded.set(false);
    if (!userId) {
      loading = Promise.resolve();
      return loading;
    }
    loading = (async () => {
      let saved: UserPreferences | null = null;
      try {
        saved = await backend.load(userId);
      } catch {
        // Carry on with the defaults if the preferences can't be loaded
      }
      // Another user may have been set while this one was loading
      if (currentUser !== userId) return;
      preferences.set(saved ?? defaultPreferences());
      loaded.set(true);
    })();
    return loading;
  }

  async function change(update: (preferences: UserPreferences) => UserPreferences) {
    const userId = currentUser;
    // Nothing to keep the change for before a user is set
    if (!userId) return;
    // Apply the change to the saved preferences, not to the defaults shown while they load
    await loading;
    if (currentUser !== userId) return;
    preferences.set(update(current));
    await backend.save(userId, current);
  }

  function dismissNotice(id: string) {
    return change((prefs) => ({
      ...prefs,
      dismissedNotices: { ...prefs.dismissedNotices, [id]: now() }
    }));
  }

  function undismissNotice(id: string) {
    return change((prefs) => {
      const { [id]: _removed, ...dismissedNotices } = prefs.dismissedNotices;
      return { ...prefs, dismissedNotices };
    });
  }

  return {
    subscribe: preferences.subscribe,
    setUser,
    dismissNotice,
    undismissNotice,
    dismissedNotices: derived(preferences, ($prefs) => new Set(Object.keys($prefs.dismissedNotices))),
    loaded: { subscribe: loaded.subscribe }
  };
}
