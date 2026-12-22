/**
 * Shared env for `bun test` (replaces the former Vitest `test.env` block).
 * Loaded via bunfig.toml `[test].preload`.
 */
process.env.JSII_DEPRECATED ??= "quiet";
process.env.SAMS_TABLE_NAME ??= "test-sams-table";
process.env.MEDIA_BUCKET_NAME ??= "test-media-bucket";
process.env.MEDIA_CLOUDFRONT_URL ??= "https://media.test.markgraefler-volleys.de";
process.env.APP_BASE_URL ??= "https://test.markgraefler-volleys.de";
process.env.MEMBER_EMAILS_SSM_PREFIX ??= "/mv/test/member-emails/";
