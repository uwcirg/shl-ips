/**
 * Loads the signed-in user's summaries (SHLs) into the shared shlStore, and keeps a status
 * alongside it so pages can tell "not loaded yet" and "couldn't load" apart from "no summaries".
 *
 * Status changes:
 * - 'pending' at the start, when the user changes (including signing out), and while retrying
 *   after a failure.
 * - 'loaded' once a fetch succeeds. A later refresh (after a token renewal, say) keeps it
 *   'loaded' and keeps the list on screen while it runs; if that refresh fails, the list
 *   already shown stays, and so does 'loaded'.
 * - 'error' when the first fetch for a user fails, or a retry after a failure fails.
 *
 * Pages reach the loader through the 'userShlsLoader' context, set by the signed-in pages'
 * layout. To refresh the list after changing a summary, use its load() or refresh() rather than
 * setting shlStore from a fetch, so the status stays right and a failed fetch can't empty the
 * list.
 */
import { get, type Writable } from 'svelte/store';
import type { SHLAdminParams } from '$lib/utils/types';

export type ShlsStatus = 'pending' | 'loaded' | 'error';

export interface UserShlsLoader {
  // Switches to the given user, clearing the previous user's summaries. An empty id (signed
  // out) just clears them.
  setUser(userId: string): void;
  // Fetches the current user's summaries into shlStore. Never throws; failures go to onError.
  // For refreshing in the background, or after a change that doesn't need the new list.
  load(): Promise<void>;
  // Fetches the current user's summaries into shlStore and returns them, throwing when they
  // can't be fetched (onError is not called; the caller decides). For flows that need the
  // new list to go on, such as finding a summary that was just created.
  refresh(): Promise<SHLAdminParams[]>;
}

export class NoUserError extends Error {
  constructor() {
    super('No user is signed in');
    this.name = 'NoUserError';
  }
}

export function createUserShlsLoader(options: {
  shlStore: Writable<SHLAdminParams[]>;
  status: Writable<ShlsStatus>;
  // Fetches the summaries, throwing when they can't be fetched
  fetchShls: () => Promise<SHLAdminParams[]>;
  onError?: (error: unknown) => void;
}): UserShlsLoader {
  const { shlStore, status, fetchShls, onError } = options;
  let currentUser = '';
  // Only the latest request's result is used, so a slow response can't overwrite a newer one
  // or show one user's summaries to another
  let latestRequest = 0;

  function setUser(userId: string) {
    if (userId === currentUser) return;
    currentUser = userId;
    latestRequest++;
    shlStore.set([]);
    status.set('pending');
  }

  // Fetches the summaries and, unless a newer request or another user has come along since,
  // puts the result into the stores. `latest` says whether this was still the newest request.
  async function attempt(): Promise<
    { ok: true; shls: SHLAdminParams[]; latest: boolean } | { ok: false; error: unknown; latest: boolean }
  > {
    const request = ++latestRequest;
    if (get(status) === 'error') status.set('pending');
    try {
      const shls = await fetchShls();
      const latest = request === latestRequest;
      if (latest) {
        shlStore.set(shls);
        status.set('loaded');
      }
      return { ok: true, shls, latest };
    } catch (error) {
      const latest = request === latestRequest;
      if (latest && get(status) !== 'loaded') status.set('error');
      return { ok: false, error, latest };
    }
  }

  async function load() {
    if (!currentUser) return;
    const result = await attempt();
    // A failure that a newer request has replaced isn't worth reporting
    if (!result.ok && result.latest) onError?.(result.error);
  }

  async function refresh() {
    if (!currentUser) throw new NoUserError();
    const result = await attempt();
    if (!result.ok) throw result.error;
    return result.shls;
  }

  return { setUser, load, refresh };
}
