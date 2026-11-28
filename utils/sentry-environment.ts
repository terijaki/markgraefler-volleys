/** Sentry release environment — never derived from NODE_ENV (dev webapp builds set NODE_ENV=production). */
export function resolveSentryEnvironment(): string {
  return process.env.CDK_ENVIRONMENT || "dev";
}
