// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHLFetchError, fetchUserShls, getUserShls } from '$lib/utils/shlServerUtils';

const API = 'https://api.example.com';

function response(body: string, init: { ok?: boolean; status?: number } = {}) {
  return { ok: init.ok ?? true, status: init.status ?? 200, text: async () => body };
}

describe('user summary fetching', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('fetchUserShls', () => {
    it('posts the user id with the token and returns the summaries', async () => {
      fetchMock.mockResolvedValue(response(JSON.stringify([{ id: 'a' }])));

      const result = await fetchUserShls(API, 'token-1', 'user-1');

      expect(fetchMock).toHaveBeenCalledWith(`${API}/user`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-1' },
        body: JSON.stringify({ userId: 'user-1' }),
        cache: 'no-store'
      });
      expect(result).toEqual([{ id: 'a' }]);
    });

    it('moves settings kept under config to the top level', async () => {
      fetchMock.mockResolvedValue(
        response(JSON.stringify([{ id: 'a', config: { label: 'For Dr. Lee', exp: 123 } }]))
      );
      expect(await fetchUserShls(API, 'token-1', 'user-1')).toEqual([
        { id: 'a', label: 'For Dr. Lee', exp: 123 }
      ]);
    });

    it('returns an empty list when the user has no summaries', async () => {
      fetchMock.mockResolvedValue(response('[]'));
      expect(await fetchUserShls(API, 'token-1', 'user-1')).toEqual([]);
    });

    it('throws without a token, without making a request', async () => {
      await expect(fetchUserShls(API, undefined, 'user-1')).rejects.toBeInstanceOf(SHLFetchError);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('throws when the server cannot be reached', async () => {
      const cause = new TypeError('Failed to fetch');
      fetchMock.mockRejectedValue(cause);
      const error = await fetchUserShls(API, 'token-1', 'user-1').catch((e) => e);
      expect(error).toBeInstanceOf(SHLFetchError);
      expect(error.cause).toBe(cause);
    });

    it('throws when the server responds with an error', async () => {
      fetchMock.mockResolvedValue(response('Unauthorized', { ok: false, status: 401 }));
      await expect(fetchUserShls(API, 'token-1', 'user-1')).rejects.toThrow(/401/);
    });

    it('throws when the response cannot be parsed', async () => {
      fetchMock.mockResolvedValue(response('<html>'));
      await expect(fetchUserShls(API, 'token-1', 'user-1')).rejects.toBeInstanceOf(SHLFetchError);
    });

    it('throws when the response is not a list', async () => {
      fetchMock.mockResolvedValue(response('null'));
      await expect(fetchUserShls(API, 'token-1', 'user-1')).rejects.toBeInstanceOf(SHLFetchError);
      fetchMock.mockResolvedValue(response('{"id":"a"}'));
      await expect(fetchUserShls(API, 'token-1', 'user-1')).rejects.toBeInstanceOf(SHLFetchError);
    });
  });

  describe('getUserShls', () => {
    it('returns the summaries with settings moved to the top level', async () => {
      fetchMock.mockResolvedValue(response(JSON.stringify([{ id: 'a', config: { label: 'L' } }])));
      expect(await getUserShls(API, 'token-1', 'user-1')).toEqual([{ id: 'a', label: 'L' }]);
    });

    it('still returns an empty list on failure', async () => {
      expect(await getUserShls(API, undefined, 'user-1')).toEqual([]);
      fetchMock.mockResolvedValue(response('Unauthorized', { ok: false, status: 401 }));
      expect(await getUserShls(API, 'token-1', 'user-1')).toEqual([]);
      fetchMock.mockResolvedValue(response('<html>'));
      expect(await getUserShls(API, 'token-1', 'user-1')).toEqual([]);
    });
  });
});
