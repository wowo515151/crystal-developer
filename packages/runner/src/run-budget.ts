import type { RunBudget } from '../../contracts/generated/dtos.js';

export const defaultRunBudget: Readonly<RunBudget> = Object.freeze({
  sourceBytes: 262144, inputBytes: 2097152, rpcBytes: 1048576, guestHeapBytes: 64 * 1024 * 1024,
  guestStackBytes: 256 * 1024, pendingCalls: 32, logEvents: 2000, logBytes: 1048576,
  wallTimeMs: 30000, compileTimeMs: 15000, artifactBytes: 16 * 1024 * 1024, nativeWorkers: 2,
});
