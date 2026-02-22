/**
 * All interfaces and types for @systemoperator/sync
 */

// Minimal workflow step interface (matches Cloudflare WorkflowStep without importing it)
export interface WorkflowStep {
  do<T>(name: string, fn: () => Promise<T>): Promise<T>;
  sleep(name: string, duration: string | number): Promise<void>;
}

// Mutable stats object tracked throughout a sync run
export interface SyncCounts {
  fetched: number;
  created: number;
  updated: number;
  unchanged: number;
  failed: number;
}

export function createSyncCounts(): SyncCounts {
  return { fetched: 0, created: 0, updated: 0, unchanged: 0, failed: 0 };
}

// Config for a sync run
export interface SyncRunConfig {
  runType: string;
  caller: string;
  useLock?: boolean;        // default: true if lockStore provided
  maxDurationMs?: number;   // default: 2 hours (Cloudflare Workflow limit)
}

// What triggers a sync
export interface SyncPayload {
  connectionId?: string;
  trigger?: string;
  [key: string]: unknown;
}

// Context passed to the user's sync function
export interface SyncRunContext {
  runId: string;
  startTime: number;
  config: SyncRunConfig;
  payload: SyncPayload;
  counts: SyncCounts;
  checkTimeout: () => boolean;
}

// Result returned from withSyncRun
export interface SyncResult {
  success: boolean;
  error?: string;
  counts: SyncCounts;
  timedOut: boolean;
}

// Products implement using @systemoperator/runs RunTracker
export interface SyncRunTracker {
  createAndStartRun(runType: string, trigger: string, input?: Record<string, unknown>): Promise<string>;
  finishRun(runId: string, output?: Record<string, unknown>): Promise<void>;
  failRun(runId: string, error: string, output?: Record<string, unknown>): Promise<void>;
}

// Products implement with their DB schema (pessimistic row-level locks)
export interface SyncLockStore {
  acquireLock(resourceId: string, lockOwner: string, timeoutMs?: number): Promise<boolean>;
  releaseLock(resourceId: string): Promise<void>;
}

// Optional notification callbacks
export interface SyncNotifier {
  onRunStarted?(runId: string, runType: string): void;
  onRunCompleted?(runId: string, runType: string, counts: SyncCounts): void;
  onRunFailed?(runId: string, runType: string, error: string): void;
}

// Options for withSyncRun
export interface WithSyncRunOptions {
  step: WorkflowStep;
  tracker: SyncRunTracker;
  config: SyncRunConfig;
  payload: SyncPayload;
  lockStore?: SyncLockStore;
  notifier?: SyncNotifier;
}

// Page processing result counts
export interface PageCounts {
  created: number;
  updated: number;
  unchanged: number;
  failed: number;
}

// Config for cursor-based pagination (e.g. Stripe)
export interface CursorPaginationConfig<T> {
  stepPrefix: string;
  fetchPage: (cursor?: string) => Promise<{ data: T[]; hasMore: boolean }>;
  processPage: (items: T[]) => Promise<PageCounts>;
  getCursor: (items: T[]) => string;
}

// Config for offset-based pagination (e.g. Mercury)
export interface OffsetPaginationConfig<T> {
  stepPrefix: string;
  limit?: number; // default 100
  fetchPage: (offset: number, limit: number) => Promise<T[]>;
  processPage: (items: T[]) => Promise<PageCounts>;
}

// Config for upsertWithHash
export interface UpsertWithHashConfig {
  insert: () => Promise<void>;
  findExisting: () => Promise<{ id: string; contentHash?: string | null } | null | undefined>;
  update: (existingId: string) => Promise<void>;
  newHash: string;
}

// Retry configuration
export interface RetryConfig {
  maxAttempts?: number;        // default: 5 (total attempts, not retries)
  initialDelayMs?: number;     // default: 1000
  maxDelayMs?: number;         // default: 60000
  backoffMultiplier?: number;  // default: 2
  jitter?: boolean;            // default: true
  isRetryable?: (error: unknown) => boolean;
  onRetry?: (attempt: number, delayMs: number, error: unknown) => void;
}

// Config for processBatchWithTimeout
export interface ProcessBatchConfig<T> {
  batchSize: number;
  checkTimeout: () => boolean;
  processItem: (item: T) => Promise<'created' | 'updated' | 'unchanged' | 'skipped' | 'failed'>;
  counts: SyncCounts;
  stepPrefix?: string;
  onBatchComplete?: (batchNum: number, processed: number, total: number) => void;
}
