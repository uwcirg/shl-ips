import { error } from '@sveltejs/kit';
import type { PageServerLoad } from '$types';
import type { SHLAdminParams } from '$lib/utils/types';
import { API_BASE } from '$lib/server/config';
import { SHLFetchError, fetchUserShls } from '$lib/utils/shlServerUtils';


export const load: PageServerLoad = async ({ params, locals, parent }) => {
  // Wait for layout data — if unauthenticated, don't bother loading
  const parentData = await parent();
  if (parentData.unauthenticated) {
    return { shl: null };
  }

  let shls: SHLAdminParams[];
  try {
    shls = await fetchUserShls(API_BASE, locals.token);
  } catch (e) {
    if (e instanceof SHLFetchError) {
      console.error("Couldn't load the user's summaries:", e.message, e.cause ?? '');
      // Not a 404: the summary may well exist, it just couldn't be checked
      throw error(503, "We couldn't load your summaries. Please try again.");
    }
    throw e;
  }
  const shl = shls.find((shl: SHLAdminParams) => shl.id === params.id);
  if (!shl) {
    throw error(404, 'Health link not found');
  }
  return { shl };
};
