/**
 * Durable retry with step.sleep() for Cloudflare Workflows.
 * Each attempt is a step.do(), backoff uses step.sleep() (survives worker restart).
 */

import type { WorkflowStep, RetryConfig } from './types.js';
import { defaultIsRetryable, FatalError } from './errors.js';

/**
 * Calculate delay with exponential backoff and optional jitter.
 */
function calculateDelay(
  attempt: number,
  initialDelayMs: number,
  maxDelayMs: number,
  backoffMultiplier: number,
  jitter: boolean,
): number {
  let delay = initialDelayMs * Math.pow(backoffMultiplier, attempt);
  delay = Math.min(delay, maxDelayMs);

  if (jitter) {
    const jitterAmount = delay * 0.25;
    delay = delay + (Math.random() * 2 - 1) * jitterAmount;
  }

  return Math.max(1, Math.floor(delay));
}

/**
 * Retry a function with exponential backoff.
 * Uses step.sleep() for durable delays that survive worker restarts.
 *
 * @param step - Workflow step (for step.do and step.sleep)
 * @param name - Unique name prefix for step names
 * @param fn - Function to retry
 * @param config - Retry configuration
 * @returns Result of successful function execution
 * @throws Last error if all attempts exhausted or FatalError encountered
 */
export async function withRetry<T>(
  step: WorkflowStep,
  name: string,
  fn: () => Promise<T>,
  config: RetryConfig = {},
): Promise<T> {
  const {
    maxAttempts = 5,
    initialDelayMs = 1000,
    maxDelayMs = 60000,
    backoffMultiplier = 2,
    jitter = true,
    isRetryable = defaultIsRetryable,
    onRetry,
  } = config;

  let lastError: Error;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      if (lastError instanceof FatalError || !isRetryable(lastError) || attempt >= maxAttempts - 1) {
        throw lastError;
      }

      const delayMs = calculateDelay(attempt, initialDelayMs, maxDelayMs, backoffMultiplier, jitter);

      if (onRetry) {
        onRetry(attempt + 1, delayMs, lastError);
      }

      const delaySec = Math.max(1, Math.ceil(delayMs / 1000));
      await step.sleep(`${name}-retry-${attempt}`, `${delaySec} second${delaySec !== 1 ? 's' : ''}`);
    }
  }

  throw lastError!;
}

/**
 * Pre-configured retry presets for common scenarios.
 */
export const RETRY_PRESETS = {
  /** Quick retries for fast operations */
  fast: {
    maxAttempts: 3,
    initialDelayMs: 1_000,
    maxDelayMs: 5_000,
    backoffMultiplier: 2,
  } satisfies RetryConfig,

  /** Standard retry for most API operations */
  standard: {
    maxAttempts: 5,
    initialDelayMs: 2_000,
    maxDelayMs: 60_000,
    backoffMultiplier: 2,
  } satisfies RetryConfig,

  /** Rate limit handling with longer backoff */
  rateLimit: {
    maxAttempts: 8,
    initialDelayMs: 5_000,
    maxDelayMs: 300_000,
    backoffMultiplier: 3,
  } satisfies RetryConfig,

  /** DNS propagation waiting */
  dns: {
    maxAttempts: 4,
    initialDelayMs: 10_000,
    maxDelayMs: 120_000,
    backoffMultiplier: 2,
  } satisfies RetryConfig,

  /** External service verification (long waits) */
  verification: {
    maxAttempts: 10,
    initialDelayMs: 30_000,
    maxDelayMs: 600_000,
    backoffMultiplier: 1.5,
  } satisfies RetryConfig,
} as const;
