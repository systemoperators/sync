/**
 * Durable pagination helpers.
 * Each page fetch/process is a step.do() for durability.
 * Checks timeout between pages for graceful partial results.
 */

import type {
  WorkflowStep,
  SyncRunContext,
  CursorPaginationConfig,
  OffsetPaginationConfig,
  PageCounts,
} from './types.js';

/**
 * Cursor-based pagination (e.g. Stripe's `has_more` + cursor pattern).
 * Each page is fetched and processed as separate durable steps.
 * Stops gracefully on timeout.
 */
export async function paginateCursor<T>(
  step: WorkflowStep,
  ctx: SyncRunContext,
  config: CursorPaginationConfig<T>,
): Promise<void> {
  let cursor: string | undefined;
  let hasMore = true;
  let pageNum = 0;

  while (hasMore) {
    if (ctx.checkTimeout()) break;

    const page = await step.do(`${config.stepPrefix}-fetch-${pageNum}`, async () => {
      return config.fetchPage(cursor);
    });

    const items = page.data;
    ctx.counts.fetched += items.length;

    if (items.length > 0) {
      const pageCounts: PageCounts = await step.do(
        `${config.stepPrefix}-process-${pageNum}`,
        async () => {
          return config.processPage(items);
        },
      );

      ctx.counts.created += pageCounts.created;
      ctx.counts.updated += pageCounts.updated;
      ctx.counts.unchanged += pageCounts.unchanged;
      ctx.counts.failed += pageCounts.failed;

      cursor = config.getCursor(items);
    }

    hasMore = page.hasMore;
    pageNum++;
  }
}

/**
 * Offset-based pagination (e.g. offset/limit pattern).
 * Each page is fetched and processed as separate durable steps.
 * Stops gracefully on timeout.
 */
export async function paginateOffset<T>(
  step: WorkflowStep,
  ctx: SyncRunContext,
  config: OffsetPaginationConfig<T>,
): Promise<void> {
  const limit = config.limit ?? 100;
  let offset = 0;
  let hasMore = true;
  let pageNum = 0;

  while (hasMore) {
    if (ctx.checkTimeout()) break;

    const items: T[] = await step.do(`${config.stepPrefix}-fetch-${pageNum}`, async () => {
      return config.fetchPage(offset, limit);
    });

    ctx.counts.fetched += items.length;

    if (items.length > 0) {
      const pageCounts: PageCounts = await step.do(
        `${config.stepPrefix}-process-${pageNum}`,
        async () => {
          return config.processPage(items);
        },
      );

      ctx.counts.created += pageCounts.created;
      ctx.counts.updated += pageCounts.updated;
      ctx.counts.unchanged += pageCounts.unchanged;
      ctx.counts.failed += pageCounts.failed;
    }

    hasMore = items.length >= limit;
    offset += limit;
    pageNum++;
  }
}
