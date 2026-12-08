import base64url from 'base64url';
import * as jose from 'jose';
import { Buffer } from 'buffer';
import type { ConfigForServer, SHLAdminParams } from '$lib/utils/types';

// Moves the settings the server keeps under `config` to the top level of the SHL
function flattenShlConfig(shl: SHLAdminParams): SHLAdminParams {
  if (shl.config) {
    shl = {
      ...shl,
      ...shl.config,
    };
    delete shl.config;
  }
  return shl;
}

function requestUserShls(apiBase: string, token: string, userId?: string): Promise<Response> {
  return fetch(`${apiBase}/user`, {
    method: 'POST',
    headers: {
      "Content-Type": 'application/json',
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify({ userId }),
    cache: 'no-store'
  });
}

/**
 * Returns an empty list when the summaries can't be fetched.
 * @deprecated A failure looks the same as a user with no summaries; use fetchUserShls.
 */
export async function getUserShls(apiBase: string, token: string | undefined, userId?: string): Promise<SHLAdminParams[]> {
  if (!token) return [];
  const res = await requestUserShls(apiBase, token, userId);
  if (!res.ok) {
    return [];
  }
  const text = await res.text();
  try {
    let shls = JSON.parse(text);
    return shls?.map(flattenShlConfig);
  } catch (e) {
    return [];
  }
}

export class SHLFetchError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SHLFetchError';
  }
}

// Fetches the user's summaries, throwing an SHLFetchError when they can't be fetched
export async function fetchUserShls(apiBase: string, token: string | undefined, userId?: string): Promise<SHLAdminParams[]> {
  if (!token) {
    throw new SHLFetchError('Not signed in');
  }
  let res: Response;
  try {
    res = await requestUserShls(apiBase, token, userId);
  } catch (e) {
    throw new SHLFetchError('Could not reach the summary server', { cause: e });
  }
  if (!res.ok) {
    throw new SHLFetchError(`The summary server responded with ${res.status}`);
  }
  let shls: unknown;
  try {
    shls = JSON.parse(await res.text());
  } catch (e) {
    throw new SHLFetchError('The summary server sent an unreadable response', { cause: e });
  }
  if (!Array.isArray(shls)) {
    throw new SHLFetchError('The summary server sent an unexpected response');
  }
  return shls.map(flattenShlConfig);
}
