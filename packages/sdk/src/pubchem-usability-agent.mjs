import { inspectJson } from '../../contracts/src/json.ts';
import { createPubChemUsabilityCatalogue } from './pubchem-usability-catalogue.mjs';

export async function dispatchPubChemUsabilityAgent(text, catalogueText, signal) {
  let requestId = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || Buffer.byteLength(text) > 8192 || typeof catalogueText !== 'string' ||
        Buffer.byteLength(catalogueText) > 65536) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 8192, maxDepth: 12, maxNodes: 512, maxArrayLength: 16, maxProperties: 32 });
    if (!command || Object.keys(command).length !== 4 || command.protocolVersion !== 1 ||
        typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,95}$/.test(command.requestId) ||
        command.method !== 'molecular.compatibility.choices' || !Array.isArray(command.arguments) || command.arguments.length !== 1)
      throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
    requestId = command.requestId;
    const argument = command.arguments[0];
    if (!argument || typeof argument !== 'object' || Array.isArray(argument) ||
        Object.keys(argument).some(key => !['operation', 'query'].includes(key)) ||
        !['list', 'inspect'].includes(argument.operation)) throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
    const service = createPubChemUsabilityCatalogue({ readCatalogueText: async () => catalogueText });
    const value = argument.operation === 'inspect' ? await service.inspect(argument.query, signal) :
      await service.list(argument.query, signal);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    const response = JSON.stringify({ protocolVersion: 1, requestId, method: command.method, ok: true, value });
    if (Buffer.byteLength(response) > 65536) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    return response;
  } catch (error) {
    const code = ['CANCELLED', 'RESOURCE_LIMIT', 'DATA_DIGEST', 'DATA_JSON', 'DATA_CORRUPT', 'VALIDATION_FAILED',
      'COVERAGE_UNAVAILABLE'].includes(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method: 'molecular.compatibility.choices', ok: false,
      error: { code, message: 'PubChem compatibility choices unavailable.' } });
  }
}
