import { base64url } from '$lib/utils/util';
import { API_BASE } from '$lib/config/config';
import * as jose from 'jose';
import { get } from 'svelte/store';
import type {
  ConfigForServer,
  IAuthService,
  ActivityEntry,
  ActivityKind,
  SHLAdminParams
} from '$lib/utils/types';
import { VIEWER_BASE } from '$lib/config/config';
import { fetchUserShls } from '$lib/utils/shlServerUtils';

export class SHLClient {
  // TODO: commit to jwt auth
  // use this to get token for each request
  auth: IAuthService;
  
  constructor(auth: IAuthService) {
    this.auth = auth;
  }

  async toLink(shl: SHLAdminParams): Promise<string> {
    const shlinkJsonPayload = {
      url: this.getSHLUrl(shl),
      exp: shl.exp || undefined,
      flag: shl.flag ?? 'P',
      key: shl.key
    };

    const encodedPayload: string = base64url.encode(JSON.stringify(shlinkJsonPayload));
    const shlinkBare = VIEWER_BASE + `shlink:/` + encodedPayload;
    return shlinkBare;
  }

  getSHLUrl(shl: SHLAdminParams): string {
    return `${API_BASE}/shl/${shl.id}`;
  }

  // Throws an SHLFetchError when the summaries can't be fetched. In the app, refresh the user's
  // list through the 'userShlsLoader' context instead, so the shared list and its status stay
  // up to date.
  async fetchUserShls(): Promise<SHLAdminParams[]> {
    const userId = await get(this.auth.userId);
    return fetchUserShls(API_BASE, await this.auth.getAccessToken(), userId);
  }

  async createShl(config: ConfigForServer = {}): Promise<SHLAdminParams> {
    const res = await fetch(`${API_BASE}/shl`, {
      method: 'POST',
      headers: {
        "Content-Type": 'application/json',
        "Authorization": `Bearer ${await this.auth.getAccessToken()}`
      },
      body: JSON.stringify(config)
    });
    const shlink = await res.text(); // shlink:/[encoded data]
    const payload = shlink.split('/');
    const decodedPayload = base64url.decode(payload[payload.length - 1]);
    const asString = new TextDecoder('utf-8').decode(decodedPayload);
    const shl: SHLAdminParams = JSON.parse(asString);
    return shl;
  }

  async deleteShl(shl: SHLAdminParams): Promise<SHLAdminParams[]> {
    const res = await fetch(`${API_BASE}/shl/${shl.id}`, {
      method: 'DELETE',
      headers: {
        "Authorization": `Bearer ${await this.auth.getAccessToken()}`
      }
    });
    const deleted = await res.json();
    return deleted;
  }

  async resetShl(shl: SHLAdminParams): Promise<boolean> {
    const res = await fetch(`${API_BASE}/shl/${shl.id}`, {
      method: 'PUT',
      body: JSON.stringify({ passcode: shl.passcode, exp: shl.exp, label: shl.label }),
      headers: {
        "Authorization": `Bearer ${await this.auth.getAccessToken()}`
      }
    });
    const updatedShl = await res.json();
    return updatedShl;
  }

  async isActive(id: string): Promise<boolean> {
    const res = await fetch(`${API_BASE}/shl/${id}/active`, {
      method: 'GET'
    });
    let content;
    const contentLength = res.headers.get('Content-Length');
    if (contentLength && parseInt(contentLength) > 0) {
      const contentType = res.headers.get('Content-Type');
  
      // Check if the content type indicates JSON
      if (contentType && contentType.includes('application/json')) {
        content = await res.json();
      } else {
        content = await res.text();
      }
    }
    if (res.ok && content !==undefined) {
      return content as boolean;
    }
    if (!res.ok) {
      if (res.status === 404) {
        if (content !== undefined && "message" in content && content.message === "Deleted") {
          throw Error(content.message);
        }
        return false;
      } else {
        return false;
      }
    }
    return false;
  }

  async reactivate(shl: SHLAdminParams): Promise<boolean> {
    const res = await fetch(`${API_BASE}/shl/${shl.id}/reactivate`, {
      method: 'PUT',
      headers: {
        "Authorization": `Bearer ${await this.auth.getAccessToken()}`
      }
    });
    const reactivated = await res.json();
    return reactivated;
  }

  async addFile(
    shl: SHLAdminParams,
    content: unknown,
    patientName: string = "",
    contentType: string = "application/smart-health-card"
  ): Promise<SHLAdminParams> {
    let contentEncrypted = await new jose.CompactEncrypt(
      new TextEncoder().encode(JSON.stringify(content))
    )
      .setProtectedHeader({
        alg: 'dir',
        enc: 'A256GCM'
      })
      .encrypt(jose.base64url.decode(shl.key));

    let added = new Date().toLocaleString();
    let label = (patientName ? patientName.charAt(0).toUpperCase() + patientName.slice(1).toLowerCase() + "'s" : "My")+ " Summary";
    new TextEncoder().encode(contentEncrypted);
    const res = await fetch(`${API_BASE}/shl/${shl.id}/file`, {
      method: 'POST',
      headers: {
        "Content-Type": contentType,
        "Authorization": `Bearer ${await this.auth.getAccessToken()}`
      },
      body: contentEncrypted
    });
    const updatedShl = await res.json();
    return await updatedShl;
  }

  async deleteFile(shl: SHLAdminParams, contentHash: string): Promise<SHLAdminParams> {
    const res = await fetch(`${API_BASE}/shl/${shl.id}/file`, {
      method: 'DELETE',
      headers: {
        "Authorization": `Bearer ${await this.auth.getAccessToken()}`
      },
      body: contentHash
    });
    const updatedShl = await res.json();
    return updatedShl;
  }

  /**
   * The user's most recent activity (views and lifecycle events, newest first) across all of their
   * SHLs, or one SHL's with `shlId`. `kind` restricts it to views ('access') or events ('event').
   * The owner's own views are left out unless `includeOwnViews` is set. The server returns at most
   * 100 entries, and 10 by default.
   */
  async getActivity(
    options: { limit?: number; shlId?: string; kind?: ActivityKind; includeOwnViews?: boolean } = {}
  ): Promise<ActivityEntry[]> {
    const params = new URLSearchParams();
    if (options.limit !== undefined) params.set('limit', String(options.limit));
    if (options.shlId) params.set('shlId', options.shlId);
    if (options.kind) params.set('kind', options.kind);
    if (options.includeOwnViews) params.set('includeOwnViews', 'true');
    const res = await fetch(`${API_BASE}/activity?${params}`, {
      method: 'GET',
      headers: {
        "Authorization": `Bearer ${await this.auth.getAccessToken()}`
      }
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch activity: ${res.status}`);
    }
    return await res.json();
  }
}
