export const hostMethods: readonly string[];
export const limits: Readonly<{
  maxRuns: number; maxIdempotencyKeys: number; eventsPerRun: number;
  eventBytesPerRun: number; eventBytes: number; runMetadataBytes: number;
  responseBytes: number; inputBytes: number; sourceBytes: number;
  artifactPageRows: number; stagedExports: number; stagedExportBytes: number;
}>;
export const retention: Readonly<{ idempotency: string; runs: string; events: string }>;
export const profileVersion: string;
