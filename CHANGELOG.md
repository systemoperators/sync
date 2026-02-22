# changelog

## 0.1.0 (2026-02-22)

- initial release
- withSyncRun lifecycle orchestration with locks, notifications, timeout tracking
- paginateCursor and paginateOffset with durable step.do() wrapping
- computeContentHash with sorted keys for deterministic SHA-256
- upsertWithHash, insertSkipDuplicates, determineAction content dedup helpers
- withRetry with step.sleep() for durable backoff, 5 presets
- RetryableError, FatalError, defaultIsRetryable error classification
- processBatchWithTimeout for timeout-aware batch processing
- checkWorkflowTimeout, createTimeoutChecker utilities
