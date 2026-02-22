/**
 * Error classification for sync workflows.
 * RetryableError triggers retry, FatalError fails immediately.
 */

export class RetryableError extends Error {
  readonly retryable = true;

  constructor(message: string, public readonly originalError?: Error) {
    super(message);
    this.name = 'RetryableError';
  }
}

export class FatalError extends Error {
  readonly retryable = false;

  constructor(message: string, public readonly originalError?: Error) {
    super(message);
    this.name = 'FatalError';
  }
}

/**
 * Smart error classification by message content and error type.
 *
 * Retryable: timeout, network, rate limit (429), 5xx, DNS, connection errors
 * Fatal: 401, 403, 404, invalid, duplicate, schema errors
 */
export function defaultIsRetryable(error: unknown): boolean {
  if (error instanceof RetryableError) return true;
  if (error instanceof FatalError) return false;

  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();

  // Retry on network/timeout errors
  if (
    message.includes('timeout') ||
    message.includes('network') ||
    message.includes('econnrefused') ||
    message.includes('enotfound') ||
    message.includes('socket') ||
    message.includes('econnreset')
  ) {
    return true;
  }

  // Retry on rate limits
  if (message.includes('rate limit') || message.includes('429') || message.includes('too many requests')) {
    return true;
  }

  // Retry on server errors (5xx)
  if (
    message.includes('500') ||
    message.includes('502') ||
    message.includes('503') ||
    message.includes('504')
  ) {
    return true;
  }

  // Retry on DNS propagation issues
  if (
    message.includes('dns') ||
    message.includes('propagation') ||
    message.includes('not verified') ||
    message.includes('verification pending')
  ) {
    return true;
  }

  // Retry on temporary unavailability
  if (message.includes('unavailable') || message.includes('temporarily')) {
    return true;
  }

  // Don't retry on client errors (4xx except 429)
  if (
    message.includes('400') ||
    message.includes('401') ||
    message.includes('403') ||
    message.includes('404') ||
    message.includes('invalid') ||
    message.includes('not found') ||
    message.includes('permission denied') ||
    message.includes('unauthorized') ||
    message.includes('duplicate') ||
    message.includes('unique')
  ) {
    return false;
  }

  // Default: don't retry unknown errors
  return false;
}
