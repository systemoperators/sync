/**
 * Workflow timeout checking.
 * Default max: 2 hours (Cloudflare Workflow limit).
 */

const DEFAULT_MAX_DURATION_MS = 2 * 60 * 60 * 1000; // 2 hours

/**
 * Check if a workflow has exceeded its maximum duration.
 * Call between pages/batches for graceful partial results.
 */
export function checkWorkflowTimeout(startTime: number, maxDurationMs?: number): boolean {
  const max = maxDurationMs ?? DEFAULT_MAX_DURATION_MS;
  return Date.now() - startTime >= max;
}

/**
 * Create a reusable timeout checker function.
 * Returns a function that returns true when the timeout has been exceeded.
 */
export function createTimeoutChecker(maxDurationMs?: number): () => boolean {
  const startTime = Date.now();
  const max = maxDurationMs ?? DEFAULT_MAX_DURATION_MS;
  return () => Date.now() - startTime >= max;
}
