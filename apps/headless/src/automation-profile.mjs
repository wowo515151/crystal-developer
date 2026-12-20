// Pure first-party publication metadata. No browser, generated or dependency imports.
export const hostMethods = Object.freeze([
  'getCapabilities', 'getApiReference', 'getSource', 'setSource', 'getInputs',
  'setInputs', 'validate', 'submitRun', 'getRun', 'cancelRun', 'readEvents',
  'startAcquiredChainACampaignSession', 'resumeAcquiredChainACampaignSession', 'getAcquiredChainACampaignSession', 'closeAcquiredChainACampaignSession', 'runAcquiredChainACampaign', 'inspectAcquiredChainACampaignProject', 'listArtifacts', 'readArtifact', 'exportProject', 'importProject', 'readSharedMaterialStudy', 'readSharedStudyConditionalCost', 'compareNistSeebeckReference', 'readLiuDetectorResponse', 'runPublicChainE', 'inspectPublicChainEProject', 'runChainE', 'inspectChainEProject', 'runSyntheticCeramic', 'inspectSyntheticCeramicProject', 'runSyntheticThermal', 'inspectSyntheticThermalProject', 'runSyntheticZT', 'runSyntheticSLME', 'inspectSyntheticZTProject', 'inspectSyntheticSLMEProject', 'runChainAGraph', 'inspectChainAGraphProject', 'runChainA', 'inspectChainAProject', 'runAcquiredChainD', 'inspectAcquiredChainDProject', 'compareChainF', 'inspectChainFComparison', 'runChainF', 'inspectChainFProject', 'runChainD', 'inspectChainDProject',
  'exportResearchPackage', 'stageImport', 'writeImportChunk', 'importResearchPackage',
  'readImportArchive', 'readImportArtifactEvidence',
  'registerHypothesis', 'importScientificRecord', 'listImportedEvidence', 'compareExperiment', 'exportResult',
]);
export const limits = Object.freeze({
  maxRuns: 256, maxIdempotencyKeys: 256, eventsPerRun: 128,
  eventBytesPerRun: 262144, eventBytes: 16384,
  runMetadataBytes: 1048576, responseBytes: 1048576,
  inputBytes: 524288, sourceBytes: 262144, artifactPageRows: 1000,
  stagedExports: 16, stagedExportBytes: 2097152,
  importStages: 2, importBytes: 2097152, importTotalBytes: 4194304,
  importChunkUTF16: 65536, importChunks: 128, importExpiryMs: 600000,
  archiveRecords: 32, archiveRawBytes: 16777216, archivePackageBytes: 2097152, archiveChunkUTF16: 65536,
});
export const retention = Object.freeze({
  idempotency: 'Current WorkbenchSession lifetime; no expiry or eviction. Capacity rejects new submissions.',
  runs: 'Current WorkbenchSession lifetime; no eviction. Persisted project artifacts survive separately.',
  events: 'Bounded per-run ring; dropped sequences are explicit gap/truncation metadata.',
});
export const profileVersion = 'crystal-in-page-r1/1.5.0';
