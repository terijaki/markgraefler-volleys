/** Edge TTL for homepage HTML (uptime checks every 10 minutes). */
export const HOME_PAGE_S_MAXAGE_SECONDS = 600;

const HOME_CACHE_CONTROL = `public, max-age=0, s-maxage=${HOME_PAGE_S_MAXAGE_SECONDS}, stale-while-revalidate=86400`;

/** Cache-Control for the public homepage document, or null when this request should stay untouched. */
export function publicHomeCacheControl(method: string, pathname: string): string | null {
  if (method !== "GET" || pathname !== "/") return null;
  return HOME_CACHE_CONTROL;
}
