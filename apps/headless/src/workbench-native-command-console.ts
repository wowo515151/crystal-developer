import { createNativeValidators } from '../../../packages/contracts/src/native-schema-runtime.mjs';
import registry from '../../../packages/contracts/registry.json' with { type: 'json' };
import { createAutomationFacade } from './automation-facade-core.ts';
import { AutomationFault } from './automation-common.ts';
import { runDeclaredSyntheticThermal, inspectDeclaredSyntheticThermalProject } from '../../../packages/chains/src/chain-thermal-service.ts';
import { runDeclaredChainF, inspectDeclaredChainFProject } from '../../../packages/chains/src/chain-f-service.ts';
import type { CatalogueRegistry } from '../../../packages/data/src/catalogue.ts';
import { workbenchBuildIdentity } from '../../web/owned-workbench/assets.mjs';

const availableMethods = Object.freeze(['getCapabilities', 'getApiReference', 'runSyntheticThermal', 'inspectSyntheticThermalProject', 'runChainF', 'inspectChainFProject']);
const names = Object.freeze(['Diagnostic','GetApiReferenceRequest','GetCapabilitiesRequest','HostCommand','Identifier',
  'JsonRecord','JsonValue','ProtocolError','SyntheticThermalProjectInspectRequest','SyntheticThermalRequest','ChainFRequest','ChainFProjectInspectRequest']);
const paths = names.map(name => 'packages/contracts/schemas/v1/' + name + '.schema.json');
const sha = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  value => value.toString(16).padStart(2, '0')).join('');
const fail = (code, message) => { throw new AutomationFault(code, message); };

/** Private, same-page native study interface. No source execution or caller-provided host. */
export async function createWorkbenchNativeCommandConsole(catalogues?: CatalogueRegistry) {
  const methods = catalogues ? availableMethods : availableMethods.slice(0, 4);
  const response = await fetch('/crystal-developer/workbench-build.json', { redirect: 'error', cache: 'no-store' });
  if (!response.ok) fail('UNAVAILABLE', 'The workbench build identity is unavailable.');
  const { identityInputs } = await response.json();
  const encoder = new TextEncoder();
  if (await sha(encoder.encode(JSON.stringify(identityInputs))) !== workbenchBuildIdentity.sha256) {
    fail('VALIDATION_FAILED', 'The workbench build identity does not match.');
  }
  const schemas = [];
  for (const [index, path] of paths.entries()) {
    const pin = identityInputs.files.find(file => file.path === path);
    if (!pin || pin.bytes > 131072) fail('UNAVAILABLE', 'A fixed command schema is unavailable.');
    const resource = await fetch('/crystal-developer/' + path, { redirect: 'error', cache: 'no-store' });
    if (!resource.ok || !resource.body) fail('UNAVAILABLE', 'A fixed command schema is unavailable.');
    const reader = resource.body.getReader(), chunks = []; let count = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        count += value.length;
        if (count > pin.bytes) fail('VALIDATION_FAILED', 'A command schema exceeds its pinned size.');
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    const bytes = new Uint8Array(count); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    if (count !== pin.bytes || await sha(bytes) !== pin.sha256) fail('VALIDATION_FAILED', 'A command schema does not match.');
    const schema = JSON.parse(new TextDecoder().decode(bytes));
    if (schema.title !== names[index] || schema.$id !== 'urn:crystal:v1:' + names[index]
      || schema.$schema !== 'http://json-schema.org/draft-07/schema#') fail('VALIDATION_FAILED', 'A command schema identity does not match.');
    schemas.push(schema);
  }
  // The native validator supports this closed draft-07 subset. Reject unknown keywords and references.
  const ids = new Set(schemas.map(schema => schema.$id));
  const allowed = new Set(['$schema','$id','title','description','$ref','type','const','enum','not','anyOf','oneOf',
    'minimum','maximum','exclusiveMinimum','exclusiveMaximum','minLength','maxLength','pattern','items',
    'additionalItems','minItems','maxItems','uniqueItems','properties','required','additionalProperties',
    'propertyNames','minProperties','maxProperties']);
  function admit(schema, root = false) {
    if (typeof schema === 'boolean') return;
    if (!schema || typeof schema !== 'object' || Array.isArray(schema) || Object.keys(schema).some(k => !allowed.has(k))
      || (!root && ['$schema','$id','title'].some(k => Object.hasOwn(schema,k)))) fail('VALIDATION_FAILED', 'Unsupported command schema.');
    if (Object.hasOwn(schema,'$ref') && (!ids.has(schema.$ref) || Object.keys(schema).some(k => k !== '$ref' && k !== 'description'))) {
      fail('VALIDATION_FAILED', 'Unresolved command schema.');
    }
    if (schema.type !== undefined) {
      const types = Array.isArray(schema.type) ? schema.type : [schema.type];
      if (!types.length || new Set(types).size !== types.length || types.some(t => !['null','boolean','number','integer','string','array','object'].includes(t))) fail('VALIDATION_FAILED', 'Unsupported command type.');
    }
    if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.length
      || schema.enum.some(v => v !== null && !['string','number','boolean'].includes(typeof v)))) fail('VALIDATION_FAILED', 'Unsupported command enum.');
    if (Object.hasOwn(schema,'const') && schema.const !== null && !['string','number','boolean'].includes(typeof schema.const)) fail('VALIDATION_FAILED', 'Unsupported command constant.');
    for (const k of ['minimum','maximum','exclusiveMinimum','exclusiveMaximum']) if (Object.hasOwn(schema,k) && !Number.isFinite(schema[k])) fail('VALIDATION_FAILED', 'Unsupported command bound.');
    for (const k of ['minLength','maxLength','minItems','maxItems','minProperties','maxProperties']) if (Object.hasOwn(schema,k)
      && (!Number.isSafeInteger(schema[k]) || schema[k] < 0)) fail('VALIDATION_FAILED', 'Unsupported command bound.');
    if (schema.pattern !== undefined) { if (typeof schema.pattern !== 'string' || schema.pattern.length > 512) fail('VALIDATION_FAILED', 'Unsupported command pattern.'); new RegExp(schema.pattern,'u'); }
    if (schema.uniqueItems !== undefined && typeof schema.uniqueItems !== 'boolean') fail('VALIDATION_FAILED', 'Unsupported command array.');
    if (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.some(k => typeof k !== 'string')
      || new Set(schema.required).size !== schema.required.length)) fail('VALIDATION_FAILED', 'Unsupported command fields.');
    if (schema.properties !== undefined) {
      if (!schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties)) fail('VALIDATION_FAILED', 'Unsupported command fields.');
      Object.values(schema.properties).forEach(v => admit(v));
    }
    for (const k of ['anyOf','oneOf']) if (schema[k] !== undefined) {
      if (!Array.isArray(schema[k]) || !schema[k].length) fail('VALIDATION_FAILED', 'Unsupported command choice.');
      schema[k].forEach(v => admit(v));
    }
    if (Array.isArray(schema.items)) schema.items.forEach(v => admit(v)); else if (schema.items !== undefined) admit(schema.items);
    for (const k of ['not','additionalItems','additionalProperties','propertyNames']) if (schema[k] !== undefined) admit(schema[k]);
  }
  schemas.forEach(schema => admit(schema, true));
  const contracts = createNativeValidators(schemas), { createAutomation } = createAutomationFacade(contracts);
  const definitions = registry.methods.filter(method => method.surface === 'host' && methods.includes(method.name));
  const validate = command => {
    if (!contracts.validateHostCommand(command)) fail('VALIDATION_FAILED', 'The command does not match the protocol.');
    if (!methods.includes(command.method)) fail('UNAVAILABLE', 'This command is unavailable in the native study console.');
    const definition = definitions.find(item => item.name === command.method);
    const validator = contracts['validate' + definition.requestSchema.split(':').at(-1)];
    if (!validator || !validator(command.arguments)) fail('VALIDATION_FAILED', 'The command arguments do not match the documented schema.');
    return command;
  };
  const api = createAutomation({ automation: async (method, request, signal) => {
    if (!methods.includes(method)) fail('UNAVAILABLE', 'This command is unavailable in the native study console.');
    if (method === 'getCapabilities') return { protocolVersion: 1, profileVersion: 'native-study-console@2',
      methods: [...methods], execution: 'fixed-synthetic-study', sourceExecution: false, publicR1: false };
    if (method === 'getApiReference') return { protocolVersion: 1, profileVersion: 'native-study-console@2',
      methods: definitions.map(item => ({ ...item, availability: 'implemented' })) };
    if (method === 'runChainF') {
      if (!catalogues) return fail('UNAVAILABLE', 'The host catalogue is unavailable.');
      return runDeclaredChainF(request as Parameters<typeof runDeclaredChainF>[0], catalogues, signal);
    }
    if (method === 'inspectChainFProject') return inspectDeclaredChainFProject(request as Parameters<typeof inspectDeclaredChainFProject>[0], signal);
    if (method === 'runSyntheticThermal') return runDeclaredSyntheticThermal(request, signal);
    if (method === 'inspectSyntheticThermalProject') return inspectDeclaredSyntheticThermalProject(request, signal);
    return fail('UNAVAILABLE', 'This command is unavailable in the native study console.');
  } });
  return Object.freeze({ validate, dispatch: (command, signal) => api.dispatch(validate(command), signal),
    agent: Object.freeze({ runChainF: api.runChainF, inspectChainFProject: api.inspectChainFProject }) });
}
