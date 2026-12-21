import type * as DTO from '../../../packages/contracts/generated/dtos.js';
import { inspectJson, JsonWireError } from '../../../packages/contracts/src/json.ts';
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
