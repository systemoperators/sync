import { RetryableError, FatalError, defaultIsRetryable } from '../src/errors.js';

describe('RetryableError', () => {
  it('has retryable = true', () => {
    const err = new RetryableError('timeout');
    expect(err.retryable).toBe(true);
    expect(err.name).toBe('RetryableError');
    expect(err.message).toBe('timeout');
  });

  it('wraps original error', () => {
    const original = new Error('network failure');
    const err = new RetryableError('retry this', original);
    expect(err.originalError).toBe(original);
  });

  it('is instance of Error', () => {
    expect(new RetryableError('test')).toBeInstanceOf(Error);
  });
});

describe('FatalError', () => {
  it('has retryable = false', () => {
    const err = new FatalError('invalid API key');
    expect(err.retryable).toBe(false);
    expect(err.name).toBe('FatalError');
  });

  it('wraps original error', () => {
    const original = new Error('401');
    const err = new FatalError('auth failed', original);
    expect(err.originalError).toBe(original);
  });
});

describe('defaultIsRetryable', () => {
  it('always retries RetryableError', () => {
    expect(defaultIsRetryable(new RetryableError('anything'))).toBe(true);
  });

  it('never retries FatalError', () => {
    expect(defaultIsRetryable(new FatalError('anything'))).toBe(false);
  });

  it('retries timeout errors', () => {
    expect(defaultIsRetryable(new Error('Request timeout after 30s'))).toBe(true);
  });

  it('retries network errors', () => {
    expect(defaultIsRetryable(new Error('Network error'))).toBe(true);
    expect(defaultIsRetryable(new Error('ECONNREFUSED'))).toBe(true);
    expect(defaultIsRetryable(new Error('ENOTFOUND'))).toBe(true);
    expect(defaultIsRetryable(new Error('socket hang up'))).toBe(true);
    expect(defaultIsRetryable(new Error('ECONNRESET'))).toBe(true);
  });

  it('retries rate limit errors', () => {
    expect(defaultIsRetryable(new Error('Rate limit exceeded'))).toBe(true);
    expect(defaultIsRetryable(new Error('429 Too Many Requests'))).toBe(true);
    expect(defaultIsRetryable(new Error('too many requests'))).toBe(true);
  });

  it('retries server errors (5xx)', () => {
    expect(defaultIsRetryable(new Error('500 Internal Server Error'))).toBe(true);
    expect(defaultIsRetryable(new Error('502 Bad Gateway'))).toBe(true);
    expect(defaultIsRetryable(new Error('503 Service Unavailable'))).toBe(true);
    expect(defaultIsRetryable(new Error('504 Gateway Timeout'))).toBe(true);
  });

  it('retries DNS/verification errors', () => {
    expect(defaultIsRetryable(new Error('DNS resolution failed'))).toBe(true);
    expect(defaultIsRetryable(new Error('Domain not verified'))).toBe(true);
    expect(defaultIsRetryable(new Error('verification pending'))).toBe(true);
  });

  it('retries unavailability', () => {
    expect(defaultIsRetryable(new Error('Service temporarily unavailable'))).toBe(true);
  });

  it('does not retry client errors', () => {
    expect(defaultIsRetryable(new Error('400 Bad Request'))).toBe(false);
    expect(defaultIsRetryable(new Error('401 Unauthorized'))).toBe(false);
    expect(defaultIsRetryable(new Error('403 Forbidden'))).toBe(false);
    expect(defaultIsRetryable(new Error('404 Not Found'))).toBe(false);
  });

  it('does not retry invalid/duplicate errors', () => {
    expect(defaultIsRetryable(new Error('Invalid input'))).toBe(false);
    expect(defaultIsRetryable(new Error('duplicate key'))).toBe(false);
    expect(defaultIsRetryable(new Error('unique constraint'))).toBe(false);
    expect(defaultIsRetryable(new Error('Permission denied'))).toBe(false);
  });

  it('does not retry unknown errors by default', () => {
    expect(defaultIsRetryable(new Error('something weird happened'))).toBe(false);
  });

  it('handles non-Error values', () => {
    expect(defaultIsRetryable('timeout error')).toBe(true);
    expect(defaultIsRetryable('random string')).toBe(false);
  });
});
