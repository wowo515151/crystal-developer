export const hostMethods: readonly string[];
export const limits: Readonly<{
  maxRuns: number; maxIdempotencyKeys: number; eventsPerRun: number;
  eventBytesPerRun: number; eventBytes: number; runMetadataBytes: number;
  responseBytes: number; inputBytes: number; sourceBytes: number;
  artifactPageRows: number; stagedExports: number; stagedExportBytes: number;
  importStages: number; importBytes: number; importTotalBytes: number;
  importChunkUTF16: number; importChunks: number; importExpiryMs: number;
  archiveRecords: number; archiveRawBytes: number; archivePackageBytes: number; archiveChunkUTF16: number;
}>;
export const retention: Readonly<{ idempotency: string; runs: string; events: string }>;
export const profileVersion: string;
