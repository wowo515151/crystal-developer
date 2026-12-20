import type * as DTO from '../../../packages/contracts/generated/dtos.js';
import * as validators from '../../../packages/contracts/generated/validators.mjs';
import registry from '../../../packages/contracts/registry.json' with { type: 'json' };
import { inspectJson, JsonWireError } from '../../../packages/contracts/src/json.ts';
import { isContractResourceLimit } from '../../../packages/contracts/src/validation-fault.ts';
import { hostMethods, limits } from './automation-profile.mjs';

export const automationMethods = hostMethods;
export type AutomationMethod = DTO.HostCommand['method'] | 'runSyntheticCeramic' | 'inspectSyntheticCeramicProject' | 'runSyntheticThermal' | 'inspectSyntheticThermalProject' | 'runSyntheticZT' | 'inspectSyntheticZTProject' | 'runSyntheticSLME' | 'inspectSyntheticSLMEProject' | 'runChainAGraph' | 'inspectChainAGraphProject' | 'runAcquiredChainD' | 'inspectAcquiredChainDProject' | 'compareChainF' | 'inspectChainFComparison' | 'startAcquiredChainACampaignSession' | 'resumeAcquiredChainACampaignSession' | 'getAcquiredChainACampaignSession' | 'closeAcquiredChainACampaignSession' | 'runAcquiredChainACampaign' | 'inspectAcquiredChainACampaignProject' | 'runPublicChainE' | 'inspectPublicChainEProject';
export interface AutomationSession {
  automation(method: AutomationMethod, request: DTO.JsonRecord, signal?: AbortSignal): Promise<unknown>;
}
export interface AutomationResponse {
  readonly protocolVersion: 1;
  readonly requestId: string;
  readonly method?: string;
  readonly ok: boolean;
  readonly value?: DTO.JsonValue;
  readonly error?: DTO.ProtocolError;
}
export class AutomationFault extends Error {
  readonly code: DTO.ProtocolError['code'];
  readonly details?: DTO.JsonValue;
  constructor(code: DTO.ProtocolError['code'], message: string, details?: DTO.JsonValue) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
export function automationCopy<T>(value: T, maxBytes = limits.responseBytes): T {
  try { inspectJson(value, { maxBytes, maxDepth: 64, maxNodes: 100000, maxArrayLength: 10000 }); }
  catch (error) {
    throw new AutomationFault(error instanceof JsonWireError ? error.code : 'SERIALIZATION_INVALID', 'Expected bounded finite ordinary JSON data.');
  }
  return JSON.parse(JSON.stringify(value));
}
export function automationError(error: unknown): DTO.ProtocolError {
  // Unknown host exceptions can contain source/emission/portable bodies. They
  // never become API error text, even if a native dependency failed noisily.
  const ownCode = error && typeof error === 'object' ? Object.getOwnPropertyDescriptor(error, 'code') : undefined;
  const candidate = error instanceof AutomationFault ? {
    code: error.code, message: error.message, diagnostics: [],
    ...(error.details !== undefined ? { details: error.details } : {}),
  } : { code: ownCode && 'value' in ownCode ? ownCode.value : 'INTERNAL_ERROR',
    message: 'The local operation failed.', diagnostics: [] };
  if (!validators.validateProtocolError(candidate)) {
    return { code: 'INTERNAL_ERROR', message: 'The local operation failed.', diagnostics: [] };
  }
  return automationCopy(candidate);
}
const host = registry.methods.filter(method => method.surface === 'host');
const validatorMap: Readonly<Record<string, ((value: unknown) => boolean) | undefined>> = validators;
function validate(schema: string, value: unknown, root = '/arguments'): void {
  const name = 'validate' + schema.slice(schema.lastIndexOf(':') + 1);
  const validator = validatorMap[name] as (((value: unknown) => boolean) & { errors?: readonly { instancePath?: unknown; params?: { missingProperty?: unknown; additionalProperty?: unknown } }[] | null }) | undefined;
  if (!validator?.(value)) {
    if (isContractResourceLimit(validator)) throw new AutomationFault('RESOURCE_LIMIT', 'Native contract validation exceeded its work or wire budget.');
    const error = validator?.errors?.[0];
    const path = typeof error?.instancePath === 'string' && error.instancePath.length <= 512 ? error.instancePath : '';
    const key = error?.params?.missingProperty ?? error?.params?.additionalProperty;
    const missing = typeof key === 'string' ? '/' + key.replaceAll('~', '~0').replaceAll('/', '~1') : '';
    throw new AutomationFault('VALIDATION_FAILED', 'Host method data failed its generated schema.', { fieldPath: (root + path + missing).slice(0, 1024) });
  }
}
function contextualError(error: unknown, method: string, requestId: string): DTO.ProtocolError {
  const protocol = automationError(error);
  const details = protocol.details && typeof protocol.details === 'object' && !Array.isArray(protocol.details) ? protocol.details : {};
  return { ...protocol, details: { ...details, method, requestId,
    fieldPath: typeof details.fieldPath === 'string' ? details.fieldPath : '/arguments' } };
}

/** One local page/session only. This installs no message listener or HTTP service. */
export function createAutomation(session: AutomationSession) {
  const invoke = async (method: AutomationMethod, request: DTO.JsonRecord = {}, requestId = 'request:' + crypto.randomUUID(), signal?: AbortSignal): Promise<DTO.JsonValue> => {
    try {
    const definition = host.find(item => item.name === method);
    if (!definition || !automationMethods.includes(method)) throw new AutomationFault('UNAVAILABLE', 'This operation is unavailable.');
    const captured = automationCopy(request);
    validate(definition.requestSchema, captured);
    let output: unknown;
    try { output = await session.automation(method, captured, signal); }
    catch (error) {
      const projected = automationError(error);
      throw new AutomationFault(projected.code, projected.message, projected.details);
    }
    const value = automationCopy(output);
    validate(definition.responseSchema, value, '/value');
    if (!validators.validateJsonValue(value)) throw new AutomationFault('SERIALIZATION_INVALID', 'Host response is not JSON data.');
    return value;
    } catch (error) {
      const protocol = contextualError(error, method, requestId);
      throw new AutomationFault(protocol.code, protocol.message, protocol.details);
    }
  };
  const dispatch = async (command: unknown, signal?: AbortSignal): Promise<AutomationResponse> => {
    let requestId = 'invalid-request';
    let method = 'invalid-request';
    try {
      const captured = automationCopy(command);
      if (!validators.validateHostCommand(captured)) throw new AutomationFault('INVALID_REQUEST', 'Expected a protocol1 HostCommand.');
      requestId = captured.requestId;
      method = captured.method;
      if (!automationMethods.some(method => method === captured.method)) throw new AutomationFault('UNAVAILABLE', 'R2 automation operations are unavailable.');
      return { protocolVersion: 1, requestId, method, ok: true, value: await invoke(captured.method, captured.arguments, requestId, signal) };
    } catch (error) {
      return { protocolVersion: 1, requestId, method, ok: false, error: contextualError(error, method, requestId) };
    }
  };
  const typed = async <T>(method: AutomationMethod, request: DTO.JsonRecord,
    validator: (value: unknown) => value is T): Promise<T> => {
    const value = await invoke(method, request);
    if (!validator(value)) {
      if (isContractResourceLimit(validator)) throw new AutomationFault('RESOURCE_LIMIT', 'Native contract validation exceeded its work or wire budget.');
      throw new AutomationFault('VALIDATION_FAILED', 'Host response failed its generated contract.');
    }
    return value;
  };
  return Object.freeze({
    protocolVersion: 1 as const, dispatch,
    getCapabilities: () => typed('getCapabilities', {}, validators.validateJsonRecord),
    getApiReference: (request: DTO.GetApiReferenceRequest = {}) => typed('getApiReference', request, validators.validateJsonRecord),
    getSource: () => typed('getSource', {}, validators.validateSourceSnapshot),
    setSource: (request: DTO.SetSourceRequest) => typed('setSource', request, validators.validateSourceSnapshot),
    getInputs: () => typed('getInputs', {}, validators.validateInputSnapshot),
    setInputs: (request: DTO.SetInputsRequest) => typed('setInputs', request, validators.validateInputSnapshot),
    validate: (request: DTO.ValidateRequest) => typed('validate', request, validators.validateJsonRecord),
    submitRun: (request: DTO.SubmitRunRequest) => typed('submitRun', request, validators.validateRunRecord),
    getRun: (request: DTO.GetRunRequest) => typed('getRun', request, validators.validateRunRecord),
    cancelRun: (request: DTO.CancelRunRequest) => typed('cancelRun', request, validators.validateRunRecord),
    readEvents: (request: DTO.ReadEventsRequest) => typed('readEvents', request, validators.validateJsonRecord),
    listArtifacts: (request: DTO.ListArtifactsRequest) => typed('listArtifacts', request, validators.validateJsonRecord),
    readArtifact: (request: DTO.ReadArtifactRequest) => typed('readArtifact', request, validators.validateArtifactPage),
    exportProject: (request: DTO.ExportProjectRequest = {}) => typed('exportProject', request, validators.validateArtifactSummary),
    readSharedMaterialStudy: (request: DTO.SharedStudyReadRequest) => typed('readSharedMaterialStudy', request, validators.validateJsonRecord),
    readSharedStudyConditionalCost: (request: DTO.SharedStudyCostReadRequest) => typed('readSharedStudyConditionalCost', request, validators.validateJsonRecord),
    compareNistSeebeckReference: (request: DTO.NistSeebeckComparisonReadRequest) => typed('compareNistSeebeckReference', request, validators.validateJsonRecord),
    readLiuDetectorResponse: (request: DTO.LiuDetectorResponseReadRequest) => typed('readLiuDetectorResponse', request, validators.validateJsonRecord),
    startAcquiredChainACampaignSession: (request: import('../../../packages/chains/src/chain-acquired-campaign-sdk-service.ts').AcquiredCampaignRequest) => typed('startAcquiredChainACampaignSession', request as unknown as DTO.JsonRecord, validators.validateAcquiredChainACampaignSessionResult),
    resumeAcquiredChainACampaignSession: (request: { reference: import('../../../packages/chains/src/chain-acquired-campaign-session.ts').AcquiredCampaignReference }) => typed('resumeAcquiredChainACampaignSession', request as unknown as DTO.JsonRecord, validators.validateAcquiredChainACampaignSessionResult),
    getAcquiredChainACampaignSession: (request: Record<string, never>) => typed('getAcquiredChainACampaignSession', request as unknown as DTO.JsonRecord, validators.validateAcquiredChainACampaignSessionStatus),
    closeAcquiredChainACampaignSession: (request: Record<string, never>) => typed('closeAcquiredChainACampaignSession', request as unknown as DTO.JsonRecord, validators.validateAcquiredChainACampaignSessionStatus),
    runAcquiredChainACampaign: (request: import('../../../packages/chains/src/chain-acquired-campaign-sdk-service.ts').AcquiredCampaignRequest) => typed('runAcquiredChainACampaign', request, validators.validateAcquiredChainACampaignWire),
    inspectAcquiredChainACampaignProject: (request: { project: string }) => typed('inspectAcquiredChainACampaignProject', request, validators.validateAcquiredChainACampaignWire),
    runPublicChainE: (request: import('../../../packages/chains/src/chain-e-public-sdk-service.ts').PublicChainERequest) => typed('runPublicChainE', request, validators.validatePublicChainEWire),
    inspectPublicChainEProject: (request: { project: string }) => typed('inspectPublicChainEProject', request, validators.validatePublicChainEWire),
    runChainE: (request: DTO.ChainEFixtureRequest) => typed('runChainE', request, validators.validateJsonRecord),
    inspectChainEProject: (request: DTO.ChainEProjectInspectRequest) => typed('inspectChainEProject', request, validators.validateJsonRecord),
    runChainAGraph: (request: import('../../../packages/chains/src/chain-a-graph-service.ts').ChainAGraphRequest) => typed('runChainAGraph', request, validators.validateJsonRecord),
    inspectChainAGraphProject: (request: import('../../../packages/chains/src/chain-a-graph-service.ts').ChainAGraphProjectInspectRequest) => typed('inspectChainAGraphProject', request, validators.validateJsonRecord),
    runSyntheticCeramic: (request: import('../../../packages/chains/src/chain-ceramic-service.ts').SyntheticCeramicRequest) => typed('runSyntheticCeramic', request, validators.validateJsonRecord),
    runSyntheticThermal: (request: import('../../../packages/chains/src/chain-thermal-service.ts').SyntheticThermalRequest) => typed('runSyntheticThermal', request, validators.validateJsonRecord),
    runSyntheticZT: (request: import('../../../packages/chains/src/chain-zt-service.ts').SyntheticZTRequest) => typed('runSyntheticZT', request, validators.validateJsonRecord),
    runSyntheticSLME: (request: import('../../../packages/chains/src/chain-slme-service.ts').SyntheticSLMERequest) => typed('runSyntheticSLME', request, validators.validateJsonRecord),
    inspectSyntheticCeramicProject: (request: import('../../../packages/chains/src/chain-ceramic-service.ts').SyntheticCeramicProjectInspectRequest) => typed('inspectSyntheticCeramicProject', request, validators.validateJsonRecord),
    inspectSyntheticThermalProject: (request: import('../../../packages/chains/src/chain-thermal-service.ts').SyntheticThermalProjectInspectRequest) => typed('inspectSyntheticThermalProject', request, validators.validateJsonRecord),
    inspectSyntheticZTProject: (request: import('../../../packages/chains/src/chain-zt-service.ts').SyntheticZTProjectInspectRequest) => typed('inspectSyntheticZTProject', request, validators.validateJsonRecord),
    inspectSyntheticSLMEProject: (request: import('../../../packages/chains/src/chain-slme-service.ts').SyntheticSLMEProjectInspectRequest) => typed('inspectSyntheticSLMEProject', request, validators.validateJsonRecord),
    runChainA: (request: DTO.ChainARequest) => typed('runChainA', request, validators.validateJsonRecord),
    inspectChainAProject: (request: DTO.ChainAProjectInspectRequest) => typed('inspectChainAProject', request, validators.validateJsonRecord),
    runAcquiredChainD: (request: import('../../../packages/chains/src/chain-comparison-sdk-service.ts').AcquiredChainDRequest) => typed('runAcquiredChainD', request, validators.validateJsonRecord),
    inspectAcquiredChainDProject: (request: { project: string }) => typed('inspectAcquiredChainDProject', request, validators.validateJsonRecord),
    compareChainF: (request: import('../../../packages/chains/src/chain-f-comparison.ts').ChainFComparisonRequest) => typed('compareChainF', request, validators.validateChainFComparisonWire),
    inspectChainFComparison: (request: { project: string }) => typed('inspectChainFComparison', request, validators.validateChainFComparisonWire),
    runChainF: (request: DTO.ChainFRequest) => typed('runChainF', request, validators.validateJsonRecord),
    inspectChainFProject: (request: DTO.ChainFProjectInspectRequest) => typed('inspectChainFProject', request, validators.validateJsonRecord),
    runChainD: (request: DTO.ChainDFixtureRequest) => typed('runChainD', request, validators.validateJsonRecord),
    inspectChainDProject: (request: DTO.ChainDProjectInspectRequest) => typed('inspectChainDProject', request, validators.validateJsonRecord),
    importProject: (request: DTO.ImportProjectRequest) => typed('importProject', request, validators.validateJsonRecord),
    exportResearchPackage: (request: DTO.ExportProjectRequest = {}) => typed('exportResearchPackage', request, validators.validateArtifactSummary),
    stageImport: (request: DTO.StageImportRequest) => typed('stageImport', request, validators.validateStageImportResult),
    writeImportChunk: (request: DTO.WriteImportChunkRequest) => typed('writeImportChunk', request, validators.validateWriteImportChunkResult),
    importResearchPackage: (request: DTO.ImportResearchPackageRequest) => typed('importResearchPackage', request, validators.validateImportResearchPackageResult),
    readImportArchive: (request: DTO.ReadImportArchiveRequest) => typed('readImportArchive', request, validators.validateReadImportArchiveResult),
    readImportArtifactEvidence: (request: DTO.ReadImportArtifactEvidenceRequest) => typed('readImportArtifactEvidence', request, validators.validateReadImportArtifactEvidenceResult),
    registerHypothesis: (request: DTO.RegisterHypothesisRequest) => typed('registerHypothesis', request, validators.validateJsonRecord),
    importScientificRecord: (request: DTO.ImportScientificRecordRequest) => typed('importScientificRecord', request, validators.validateJsonRecord),
    listImportedEvidence: (request: DTO.ListImportedEvidenceRequest = {}) => typed('listImportedEvidence', request, validators.validateJsonRecord),
    compareExperiment: (request: DTO.CompareExperimentRequest) => typed('compareExperiment', request, validators.validateJsonRecord),
    exportResult: (request: DTO.ExportResultRequest) => typed('exportResult', request, validators.validateArtifactSummary),
  });
}
export type InPageAutomation = ReturnType<typeof createAutomation>;
export function installAutomation(target: Window, session: AutomationSession): () => void {
  if (Object.hasOwn(target, 'crystalDeveloper')) throw new AutomationFault('REVISION_CONFLICT', 'A local automation session is already installed.');
  const api = createAutomation(session);
  Object.defineProperty(target, 'crystalDeveloper', { value: api, configurable: true, enumerable: true, writable: false });
  return () => {
    if (target.crystalDeveloper === api) delete target.crystalDeveloper;
  };
}
declare global {
  interface Window { crystalDeveloper?: InPageAutomation }
}
