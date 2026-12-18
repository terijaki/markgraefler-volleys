import { absoluteUrl, PUBLIC_SITE_PATHS } from "./seo";

export function buildPublicSitemapUrls(teamSlugs: readonly string[]): string[] {
  const urls = PUBLIC_SITE_PATHS.map((path) => absoluteUrl(path));
  for (const slug of teamSlugs) {
    urls.push(absoluteUrl(`/teams/${slug}`));
  }
  return urls;
}
