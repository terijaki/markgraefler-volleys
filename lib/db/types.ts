/**
 * Shared DB-related types for SAMS / social DynamoDB access.
 * Club content types live in `app/src/content`.
 */

/** Pagination cursor for paginated repository results */
export type PaginationCursor = string;

/** Standard list result shape (cursor omitted when all pages are fetched). */
export type PaginatedListResult<T> = {
  items: T[];
  lastEvaluatedKey?: PaginationCursor;
};
