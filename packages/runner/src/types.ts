import type { JsonValue as WireJsonValue, SourceSnapshot } from '../../contracts/generated/dtos.js';
import type { BridgeLimits, BridgeReport, GuestBridgeConfig } from './bridge.ts';
import type { BridgeRequest } from '../../contracts/generated/dtos.js';

export type RuntimeErrorCode =
  | 'INVALID_REQUEST' | 'SERIALIZATION_INVALID' | 'RESOURCE_LIMIT' | 'UNSUPPORTED' | 'UNAVAILABLE'
  | 'DEPENDENCY_UNAVAILABLE' | 'UNAWAITED_OPERATION' | 'RUNTIME_ERROR' | 'CANCELLED' | 'TIMED_OUT' | 'INTERNAL_ERROR';
export type JsonValue = WireJsonValue;
export interface RuntimeBudget {
  timeoutMs: number;
  memoryBytes: number;
  stackBytes: number;
  maxJobs: number;
  jobsPerTurn: number;
  turnMillis: number;
}
export interface RuntimeRequest {
  protocolVersion: 1;
  runId: string;
  javascript: string;
  source: Pick<SourceSnapshot, 'hash' | 'revision'>;
  inputs: JsonValue;
  seed: number;
  budget?: Partial<RuntimeBudget>;
  bridgeLimits?: Partial<BridgeLimits>;
}
export interface RuntimeFailure {
  code: RuntimeErrorCode;
  category: 'runtime' | 'resource';
  message: string;
  name?: string;
  rawStack?: string;
  guestCode?: string;
  phase?: string;
  resourceHint?: 'engine-memory' | 'engine-stack';
  classificationBasis?: 'guest-reported-engine-signature';
}
export interface RuntimeStats {
  elapsedMs: number;
  jobsExecuted: number;
  turns: number;
  vmCreated: boolean | null;
  disposed: boolean | null;
  limits: RuntimeBudget;
  seed: number;
  randomAlgorithm: 'mulberry32-v1';
  sourceHash: string;
  sourceRevision: number;
  cleanupError?: string;
  workerTerminated?: boolean;
  hardStop?: boolean;
}
export interface RuntimeResult {
  protocolVersion: 1;
  runId: string;
  state: 'succeeded' | 'failed' | 'cancelled' | 'timed_out';
  error?: RuntimeFailure;
  stats: RuntimeStats;
  bridge?: BridgeReport;
  partialOutputs?: boolean;
}
export interface RuntimeHost {
  now(): number;
  yieldControl(): Promise<void>;
  isCancelled?(): boolean;
  /** Trusted registry SDK paths; these reject UNAVAILABLE until CD-015 installs a broker. */
  sdkMethods?: readonly string[];
  onTurn?(stats: Readonly<RuntimeStats>): void;
  onPhase?(phase: RuntimePhase): void;
  bridge?: GuestBridgeConfig;
}
export type RuntimePhase = 'initializing' | 'running' | 'finalizing';
export interface RuntimeExecutionOptions { onPhase?(phase: RuntimePhase): void }
export type RuntimeWorkerRequest =
  | { protocolVersion: 1; type: 'execute'; request: RuntimeRequest; nativeBridgeToken?: string }
  | { protocolVersion: 1; type: 'cancel'; runId: string }
  | { protocolVersion: 1; type: 'bridge-response'; runId: string; response: unknown };
export type RuntimeWorkerResponse =
  | { protocolVersion: 1; type: 'result'; runId: string; result: RuntimeResult }
  | { protocolVersion: 1; type: 'phase'; runId: string; source: RuntimeRequest['source']; phase: RuntimePhase }
  | { protocolVersion: 1; type: 'bridge-request'; runId: string; request: BridgeRequest }
  | { protocolVersion: 1; type: 'bridge-cancel'; runId: string; requestId: string };
