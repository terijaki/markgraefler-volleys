import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import { contentImagesPlugin } from "./app/vite/contentImagesPlugin.ts";
import { localAwsResourceEnvPlugin } from "./app/vite/localAwsResourceEnv.ts";

const isProd = process.env.CDK_ENVIRONMENT === "prod";
const isTest = process.env.VITEST === "true";
const isDevServer = process.argv.some((arg) => arg === "dev" || arg === "serve");

// Public pages are not personalized (see app/src/routes/_layout.tsx) and only need to be
// as fresh as their underlying SAMS/content data, which itself refreshes on the order of
// minutes. A short CDN-only cache (`s-maxage`) lets CloudFront absorb most traffic without
// invoking the Lambda on every request — this is what keeps traffic spikes from throttling
// the WebApp Lambda. `max-age=0` still forces browsers to revalidate on every navigation.
const PUBLIC_PAGE_CACHE_CONTROL = "public, max-age=0, s-maxage=60, stale-while-revalidate=300";

export default defineConfig(async () => {
  const [{ tanstackStart }, reactModule] = await Promise.all([
    import("@tanstack/react-start/plugin/vite"),
    import("@vitejs/plugin-react"),
  ]);
  const react = reactModule.default;

  const plugins = isTest
    ? [
        localAwsResourceEnvPlugin(),
        contentImagesPlugin(),
        tanstackStart({ srcDirectory: "app/src" }),
        react(),
      ]
    : await (async () => {
        const [{ nitro }, { varlockVitePlugin }, babelModule, { sentryTanstackStart }] =
          await Promise.all([
            import("nitro/vite"),
            import("@varlock/vite-integration"),
            import("@rolldown/plugin-babel"),
            import("@sentry/tanstackstart-react/vite"),
          ]);

        return [
          ...(isDevServer ? [varlockVitePlugin()] : []),
          localAwsResourceEnvPlugin(),
          contentImagesPlugin(),
          nitro({
            preset: "aws-lambda",
            awsLambda: {
              streaming: true,
            },
            hooks: {
              "rollup:before"(_nitro, rollupConfig) {
                rollupConfig.input = resolve(process.cwd(), "app/lambda/aws-lambda-streaming.ts");
              },
            },
            output: {
              publicDir: "app/.output/public",
              serverDir: "app/.output/server",
            },
            // Keep AWS SDK v3 packages external to avoid broken transformed chunks in Lambda runtime.
            rollupConfig: {
              external: [/^@aws-sdk\//],
            },
            rolldownConfig: {
              external: [/^@aws-sdk\//],
            },
            publicAssets: [{ dir: "app/public", maxAge: 0 }],
            // Public, non-personalized pages get a short CloudFront edge cache (see
            // `ssrCachePolicy` in lib/webapp-stack.ts) so most traffic is served from the CDN
            // instead of invoking the Lambda on every request. `s-maxage` controls the shared
            // (CDN) cache; `max-age=0` keeps browsers always revalidating. Homepage `/` Cache-Control
            // is set at runtime in `app/src/start.ts` (cookie-aware anonymous vs signed-in).
            // Admin/auth routes are explicitly marked `no-store` as a safety net.
            routeRules: {
              "/tabelle": { headers: { "cache-control": PUBLIC_PAGE_CACHE_CONTROL } },
              "/matches": { headers: { "cache-control": PUBLIC_PAGE_CACHE_CONTROL } },
              "/matches/**": { headers: { "cache-control": PUBLIC_PAGE_CACHE_CONTROL } },
              "/teams": { headers: { "cache-control": PUBLIC_PAGE_CACHE_CONTROL } },
              "/teams/**": { headers: { "cache-control": PUBLIC_PAGE_CACHE_CONTROL } },
              "/brand": { headers: { "cache-control": PUBLIC_PAGE_CACHE_CONTROL } },
              "/live": { headers: { "cache-control": PUBLIC_PAGE_CACHE_CONTROL } },
              "/impressum": { headers: { "cache-control": PUBLIC_PAGE_CACHE_CONTROL } },
              "/datenschutz": { headers: { "cache-control": PUBLIC_PAGE_CACHE_CONTROL } },
              "/member": { headers: { "cache-control": PUBLIC_PAGE_CACHE_CONTROL } },
            },
          }),
          tanstackStart({ srcDirectory: "app/src" }),
          react(),
          babelModule.default({ presets: [reactModule.reactCompilerPreset()] }),
          sentryTanstackStart({
            // Sentry org/project slugs (EU region via sentryUrl below).
            org: "markgraefler-volleys",
            project: "markgraefler-volleys-website",
            sentryUrl: "https://de.sentry.io",
            authToken: process.env.SENTRY_AUTH_TOKEN,
            silent: !isProd,
          }),
        ];
      })();

  return {
    plugins,
    build: {
      sourcemap: true,
    },
    server: {
      port: 3080,
    },
    publicDir: "app/public",
    resolve: {
      tsconfigPaths: true,
    },
    test: {
      // Vitest v4 compatibility: preserve mock call history.
      // Remove after tests no longer rely on calls from setup or earlier tests.
      // https://vitest.dev/guide/migration/#clearmocks-is-enabled-by-default
      clearMocks: false,
      root: ".",
      silent: true,
      include: ["**/*.test.ts", "**/*.test.tsx"],
      reporters:
        process.env.GITHUB_ACTIONS === "true" ? ["default", "github-actions"] : ["default"],
      env: {
        // Suppress jsii deprecation warnings from aws-cdk-lib
        JSII_DEPRECATED: "quiet",
        SAMS_TABLE_NAME: "test-sams-table",
        MEDIA_BUCKET_NAME: "test-media-bucket",
        MEDIA_CLOUDFRONT_URL: "https://media.test.markgraefler-volleys.de",
        APP_BASE_URL: "https://test.markgraefler-volleys.de",
        MEMBER_EMAILS_SSM_PREFIX: "/mv/test/member-emails/",
      },
    },
  };
});
