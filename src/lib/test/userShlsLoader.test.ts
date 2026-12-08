import { describe, expect, it, vi } from 'vitest';
import { get, writable } from 'svelte/store';
import { NoUserError, createUserShlsLoader, type ShlsStatus } from '$lib/stores/userShlsLoader';
import type { SHLAdminParams } from '$lib/utils/types';

function shl(id: string): SHLAdminParams {
  return { id, url: `https://example.org/${id}`, managementToken: 't', key: 'k', files: [] };
}

// A fetch whose results the test hands out one call at a time
function controlledFetch() {
  const calls: Array<{ resolve: (shls: SHLAdminParams[]) => void; reject: (e: unknown) => void }> = [];
  const fetchShls = vi.fn(
    () => new Promise<SHLAdminParams[]>((resolve, reject) => calls.push({ resolve, reject }))
  );
  return { fetchShls, calls };
}

function setup(fetchShls: () => Promise<SHLAdminParams[]>) {
  const shlStore = writable<SHLAdminParams[]>([]);
  const status = writable<ShlsStatus>('pending');
  const onError = vi.fn();
  const loader = createUserShlsLoader({ shlStore, status, fetchShls, onError });
  return { shlStore, status, onError, loader };
}

describe('createUserShlsLoader', () => {
  it('loads the summaries and marks them loaded', async () => {
    const { shlStore, status, loader } = setup(async () => [shl('a')]);
    loader.setUser('user-1');
    expect(get(status)).toBe('pending');

    await loader.load();
    expect(get(shlStore)).toEqual([shl('a')]);
    expect(get(status)).toBe('loaded');
  });

  it('marks an empty list as loaded, not pending', async () => {
    const { status, loader } = setup(async () => []);
    loader.setUser('user-1');
    await loader.load();
    expect(get(status)).toBe('loaded');
  });

  it('does nothing before a user is set', async () => {
    const fetchShls = vi.fn(async () => [shl('a')]);
    const { status, loader } = setup(fetchShls);
    await loader.load();
    expect(fetchShls).not.toHaveBeenCalled();
    expect(get(status)).toBe('pending');
  });

  it('reports an error when the first load fails', async () => {
    const failure = new Error('offline');
    const { shlStore, status, onError, loader } = setup(async () => {
      throw failure;
    });
    loader.setUser('user-1');
    await loader.load();

    expect(get(status)).toBe('error');
    expect(get(shlStore)).toEqual([]);
    expect(onError).toHaveBeenCalledWith(failure);
  });

  it('goes back to pending while retrying, then loads', async () => {
    const { fetchShls, calls } = controlledFetch();
    const { shlStore, status, loader } = setup(fetchShls);
    loader.setUser('user-1');

    const first = loader.load();
    calls[0].reject(new Error('offline'));
    await first;
    expect(get(status)).toBe('error');

    const retry = loader.load();
    expect(get(status)).toBe('pending');
    calls[1].resolve([shl('a')]);
    await retry;
    expect(get(status)).toBe('loaded');
    expect(get(shlStore)).toEqual([shl('a')]);
  });

  it('keeps the loaded list on screen while refreshing', async () => {
    const { fetchShls, calls } = controlledFetch();
    const { shlStore, status, loader } = setup(fetchShls);
    loader.setUser('user-1');
    const first = loader.load();
    calls[0].resolve([shl('a')]);
    await first;

    const refresh = loader.load();
    expect(get(status)).toBe('loaded');
    expect(get(shlStore)).toEqual([shl('a')]);
    calls[1].resolve([shl('a'), shl('b')]);
    await refresh;
    expect(get(shlStore)).toEqual([shl('a'), shl('b')]);
  });

  it('keeps the loaded list when a refresh fails, and still reports the failure', async () => {
    const { fetchShls, calls } = controlledFetch();
    const { shlStore, status, onError, loader } = setup(fetchShls);
    loader.setUser('user-1');
    const first = loader.load();
    calls[0].resolve([shl('a')]);
    await first;

    const refresh = loader.load();
    calls[1].reject(new Error('offline'));
    await refresh;
    expect(get(status)).toBe('loaded');
    expect(get(shlStore)).toEqual([shl('a')]);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("clears the previous user's summaries when the user changes", async () => {
    const { shlStore, status, loader } = setup(async () => [shl('a')]);
    loader.setUser('user-1');
    await loader.load();

    loader.setUser('user-2');
    expect(get(shlStore)).toEqual([]);
    expect(get(status)).toBe('pending');
  });

  it('clears the summaries when the user signs out', async () => {
    const { shlStore, status, loader } = setup(async () => [shl('a')]);
    loader.setUser('user-1');
    await loader.load();

    loader.setUser('');
    expect(get(shlStore)).toEqual([]);
    expect(get(status)).toBe('pending');
  });

  it('changes nothing when the same user is set again', async () => {
    const { shlStore, status, loader } = setup(async () => [shl('a')]);
    loader.setUser('user-1');
    await loader.load();

    loader.setUser('user-1');
    expect(get(shlStore)).toEqual([shl('a')]);
    expect(get(status)).toBe('loaded');
  });

  it("ignores a slow response for a previous user", async () => {
    const { fetchShls, calls } = controlledFetch();
    const { shlStore, status, onError, loader } = setup(fetchShls);
    loader.setUser('user-1');
    const forUser1 = loader.load();

    loader.setUser('user-2');
    const forUser2 = loader.load();
    calls[1].resolve([shl('b')]);
    calls[0].resolve([shl('a')]);
    await Promise.all([forUser1, forUser2]);

    expect(get(shlStore)).toEqual([shl('b')]);
    expect(get(status)).toBe('loaded');
    expect(onError).not.toHaveBeenCalled();
  });

  it('uses only the latest of overlapping loads', async () => {
    const { fetchShls, calls } = controlledFetch();
    const { shlStore, status, onError, loader } = setup(fetchShls);
    loader.setUser('user-1');
    const older = loader.load();
    const newer = loader.load();

    calls[1].resolve([shl('new')]);
    calls[0].reject(new Error('stale failure'));
    await Promise.all([older, newer]);

    expect(get(shlStore)).toEqual([shl('new')]);
    expect(get(status)).toBe('loaded');
    expect(onError).not.toHaveBeenCalled();
  });

  describe('refresh', () => {
    it('returns the summaries and puts them in the store', async () => {
      const { shlStore, status, loader } = setup(async () => [shl('a')]);
      loader.setUser('user-1');

      expect(await loader.refresh()).toEqual([shl('a')]);
      expect(get(shlStore)).toEqual([shl('a')]);
      expect(get(status)).toBe('loaded');
    });

    it('throws when the summaries cannot be fetched, without calling onError', async () => {
      const failure = new Error('offline');
      const { status, onError, loader } = setup(async () => {
        throw failure;
      });
      loader.setUser('user-1');

      await expect(loader.refresh()).rejects.toBe(failure);
      expect(get(status)).toBe('error');
      expect(onError).not.toHaveBeenCalled();
    });

    it('keeps the loaded list when it fails after an earlier load', async () => {
      const { fetchShls, calls } = controlledFetch();
      const { shlStore, status, loader } = setup(fetchShls);
      loader.setUser('user-1');
      const first = loader.load();
      calls[0].resolve([shl('a')]);
      await first;

      const refreshing = loader.refresh();
      calls[1].reject(new Error('offline'));
      await expect(refreshing).rejects.toThrow('offline');
      expect(get(shlStore)).toEqual([shl('a')]);
      expect(get(status)).toBe('loaded');
    });

    it('throws when no user is set', async () => {
      const fetchShls = vi.fn(async () => [shl('a')]);
      const { loader } = setup(fetchShls);
      await expect(loader.refresh()).rejects.toBeInstanceOf(NoUserError);
      expect(fetchShls).not.toHaveBeenCalled();
    });

    it('still returns its own result when a newer request has replaced it', async () => {
      const { fetchShls, calls } = controlledFetch();
      const { shlStore, loader } = setup(fetchShls);
      loader.setUser('user-1');
      const refreshing = loader.refresh();
      const newer = loader.load();

      calls[1].resolve([shl('newer')]);
      calls[0].resolve([shl('older')]);
      expect(await refreshing).toEqual([shl('older')]);
      await newer;
      expect(get(shlStore)).toEqual([shl('newer')]);
    });
  });
});
