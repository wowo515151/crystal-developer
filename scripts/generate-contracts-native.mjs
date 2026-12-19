// Explicit isolated first-party generation. The historical hosted generator
// and its reviewed manifest remain unchanged.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, mkdirSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha = value => createHash('sha256').update(value).digest('hex');
const sort = v => Array.isArray(v) ? v.map(sort) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v;
const canonical = v => JSON.stringify(sort(v));
const annotations = new Set(['$schema', '$id', 'title', 'description']);
const allowed = new Set([...annotations, '$ref', 'type', 'const', 'enum', 'not', 'anyOf', 'oneOf',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'pattern',
  'items', 'additionalItems', 'minItems', 'maxItems', 'uniqueItems', 'properties', 'required',
  'additionalProperties', 'propertyNames', 'minProperties', 'maxProperties']);
const types = new Set(['null', 'boolean', 'number', 'integer', 'string', 'array', 'object']);
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export function admitSchema(s, byId, rootNode = false) {
  if (typeof s === 'boolean') return;
  assert.ok(record(s), 'schema must be an object or boolean');
  for (const k of Object.keys(s)) assert.ok(allowed.has(k), 'unsupported schema keyword: ' + k);
  for (const k of ['$schema', '$id', 'title']) if (Object.hasOwn(s, k)) assert.ok(rootNode, 'nested schema identity');
  if (s.$ref !== undefined) {
    assert.ok(typeof s.$ref === 'string' && byId.has(s.$ref), 'unresolved or external reference');
    assert.ok(Object.keys(s).every(k => k === '$ref' || k === 'description'), 'unsupported reference siblings');
  }
  if (s.type !== undefined) {
    const list = Array.isArray(s.type) ? s.type : [s.type];
    assert.ok(list.length && new Set(list).size === list.length && list.every(t => types.has(t)), 'invalid type');
  }
  if (s.enum !== undefined) assert.ok(Array.isArray(s.enum) && s.enum.length && s.enum.every(v => v === null || ['string', 'number', 'boolean'].includes(typeof v)), 'unsupported enum');
  if (Object.hasOwn(s, 'const')) assert.ok(s.const === null || ['string', 'number', 'boolean'].includes(typeof s.const), 'unsupported const');
  for (const k of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'])
    if (Object.hasOwn(s, k)) assert.ok(Number.isFinite(s[k]), 'invalid numeric bound');
  for (const k of ['minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties'])
    if (Object.hasOwn(s, k)) assert.ok(Number.isSafeInteger(s[k]) && s[k] >= 0, 'invalid size bound');
  if (s.pattern !== undefined) { assert.equal(typeof s.pattern, 'string'); assert.ok(s.pattern.length <= 512); new RegExp(s.pattern, 'u'); }
  if (s.uniqueItems !== undefined) assert.equal(typeof s.uniqueItems, 'boolean');
  if (s.required !== undefined) assert.ok(Array.isArray(s.required) && s.required.every(k => typeof k === 'string') && new Set(s.required).size === s.required.length);
  if (s.properties !== undefined) {
    assert.ok(record(s.properties));
    for (const child of Object.values(s.properties)) admitSchema(child, byId);
  }
  for (const k of ['anyOf', 'oneOf']) if (s[k] !== undefined) {
    assert.ok(Array.isArray(s[k]) && s[k].length); s[k].forEach(child => admitSchema(child, byId));
  }
  if (Array.isArray(s.items)) { assert.ok(s.items.length); s.items.forEach(child => admitSchema(child, byId)); }
  else if (s.items !== undefined) admitSchema(s.items, byId);
  for (const k of ['not', 'additionalItems', 'additionalProperties', 'propertyNames'])
    if (s[k] !== undefined) admitSchema(s[k], byId);
}

// The historical generator uses the same transitive, annotation-sensitive
// compatibility rule. Keep its baseline as evidence, not a native output.
function registrySnapshot(registry, byId) {
  const schemaHash = id => {
    const visited = new Set();
    const visit = next => {
      if (visited.has(next)) return;
      const schema = byId.get(next); assert.ok(schema, 'unresolved schema ' + next); visited.add(next);
      const walk = value => {
        if (!value || typeof value !== 'object') return;
        if (value.$ref) visit(value.$ref);
        for (const item of Object.values(value)) walk(item);
      };
      walk(schema);
    };
    visit(id);
    return sha(canonical([...visited].sort().map(next => [next, byId.get(next)])));
  };
  return { protocolVersion: registry.protocolVersion,
    ...(registry.rowSchemas ? { rowSchemas: Object.fromEntries(Object.entries(registry.rowSchemas).map(([kind, id]) => [kind, { schema: id, hash: schemaHash(id) }])) } : {}),
    ...(registry.rowPaging ? { rowPaging: registry.rowPaging } : {}),
    methods: registry.methods.map(m => ({ name: m.name, surface: m.surface, parameterStyle: m.parameterStyle,
      execution: m.execution, contractStatus: m.contractStatus, requestSchema: m.requestSchema, responseSchema: m.responseSchema,
      requestHash: schemaHash(m.requestSchema), responseHash: schemaHash(m.responseSchema), units: m.units
    })).sort((a, b) => a.name.localeCompare(b.name, 'en')) };
}

export function assertNativeRegistryCompatible(previous, next) {
  assert.ok(previous && next && Number.isInteger(previous.protocolVersion) && Number.isInteger(next.protocolVersion));
  assert.ok(next.protocolVersion >= previous.protocolVersion, 'protocol version cannot decrease');
  if (next.protocolVersion > previous.protocolVersion) return;
  for (const [kind, binding] of Object.entries(previous.rowSchemas ?? {}))
    assert.equal(canonical(next.rowSchemas?.[kind]), canonical(binding), 'incompatible row schema: ' + kind);
  if (previous.rowPaging) assert.equal(canonical(next.rowPaging), canonical(previous.rowPaging), 'incompatible typed paging metadata');
  const methods = new Map(next.methods.map(m => [m.surface + ':' + m.name, m]));
  for (const before of previous.methods) {
    const after = methods.get(before.surface + ':' + before.name);
    assert.ok(after, 'incompatible method deletion: ' + before.name);
    for (const field of ['surface', 'parameterStyle', 'execution'])
      assert.equal(after[field], before[field], 'incompatible ' + field + ': ' + before.name);
    if (before.contractStatus === 'defined') {
      assert.equal(after.contractStatus, 'defined', 'defined method became pending: ' + before.name);
      for (const field of ['requestSchema', 'responseSchema', 'requestHash', 'responseHash', 'units'])
        assert.equal(canonical(after[field]), canonical(before[field]), 'incompatible ' + field + ': ' + before.name);
    }
  }
}

function typeOf(s) {
  if (s === true) return 'unknown';
  if (s === false || s.not && Object.keys(s.not).length === 0) return 'never';
  if (s.$ref) return s.$ref.slice('urn:crystal:v1:'.length);
  if (Object.hasOwn(s, 'const')) return JSON.stringify(s.const);
  if (s.enum) return s.enum.map(v => JSON.stringify(v)).join(' | ');
  if (s.anyOf || s.oneOf) return '(' + (s.anyOf ?? s.oneOf).map(typeOf).join(' | ') + ')';
  if (Array.isArray(s.type)) return '(' + s.type.map(type => typeOf({ ...s, type })).join(' | ') + ')';
  switch (s.type) {
    case 'integer': case 'number': return 'number';
    case 'string': case 'boolean': case 'null': return s.type;
    case 'array':
      if (Array.isArray(s.items)) {
        assert.equal(s.additionalItems, false, 'native declaration emitter requires closed tuples');
        assert.ok((s.minItems ?? 0) <= s.items.length && (s.maxItems ?? s.items.length) <= s.items.length);
        return '[' + s.items.slice(0, s.maxItems ?? s.items.length).map((v, i) =>
          i < (s.minItems ?? 0) ? typeOf(v) : '(' + typeOf(v) + ')?').join(', ') + ']';
      }
      return 'Array<' + typeOf(s.items ?? true) + '>';
    case 'object': {
      const props = s.properties ?? {}, required = new Set(s.required ?? []);
      assert.ok([...required].every(k => Object.hasOwn(props, k)), 'required undeclared property');
      const members = Object.entries(props).map(([k, v]) => JSON.stringify(k) + (required.has(k) ? '' : '?') + ': ' + typeOf(v) + ';');
      if (s.additionalProperties !== false) {
        assert.equal(members.length, 0, 'mixed index and named properties need an explicit declaration strategy');
        members.push('[key: string]: ' + typeOf(s.additionalProperties ?? true) + ';');
      }
      return '{ ' + members.join(' ') + ' }';
    }
    default: throw Error('unsupported declaration shape');
  }
}

function sdk(dtos, registry, byId) {
  const tree = Object.create(null);
  const signature = m => {
    const request = byId.get(m.requestSchema)?.title, response = byId.get(m.responseSchema)?.title;
    assert.ok(request && response, 'unresolved method schema');
    if (registry.rowPaging?.method === m.name && m.surface === 'sdk') {
      const i = registry.rowPaging.optionsArgumentIndex;
      return '{ <K extends keyof RowSchemaMap>(collection: TypedCollectionRef<K>, options: ' + request + '[' + i + ']): Promise<TypedResultPage<K>>; (...args: ' + request + '): Promise<' + response + '>; }';
    }
    const args = m.parameterStyle === 'tuple'
      ? '...args: ' + (m.contractStatus === 'pending' ? '[unavailable: ' + request + ']' : request) : 'input: ' + request;
    return '(' + args + ') => ' + (m.execution === 'guest_local' ? response : 'Promise<' + response + '>');
  };
  for (const m of registry.methods.filter(m => m.surface === 'sdk')) {
    const parts = m.name.split('.'), name = parts.pop(); let node = tree;
    for (const part of parts) {
      assert.match(part, /^[a-zA-Z][a-zA-Z0-9]*$/);
      node = node[part] ??= Object.create(null); assert.equal(typeof node, 'object', 'SDK namespace collision');
    }
    assert.match(name, /^[a-zA-Z][a-zA-Z0-9]*$/);
    assert.ok(!Object.hasOwn(node, name)); node[name] = signature(m);
  }
  const members = (node, indent) => Object.keys(node).sort().map(k => typeof node[k] === 'string'
    ? indent + 'readonly ' + k + ': ' + node[k] + ';'
    : indent + 'readonly ' + k + ': {\n' + members(node[k], indent + '  ') + '\n' + indent + '};').join('\n');
  const host = registry.methods.filter(m => m.surface === 'host').sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .map(m => '    readonly ' + JSON.stringify(m.name) + ': ' + signature(m) + ';').join('\n');
  const p = registry.rowPaging;
  const rows = p ? '\n  export interface RowSchemaMap {\n' + Object.entries(registry.rowSchemas).sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([k, id]) => '    readonly ' + JSON.stringify(k) + ': ' + byId.get(id).title + ';').join('\n') + '\n  }\n' +
    '  export type TypedCollectionRef<K extends keyof RowSchemaMap> = Omit<' + byId.get(p.collectionSchema).title + ', ' + JSON.stringify(p.rowTypeField) + '> & { readonly ' + JSON.stringify(p.rowTypeField) + ': K };\n' +
    '  export type TypedResultPage<K extends keyof RowSchemaMap> = Omit<' + byId.get(p.responseSchema).title + ', ' + JSON.stringify(p.rowsField) + '> & { readonly ' + JSON.stringify(p.rowsField) + ': RowSchemaMap[K][] };\n' : '';
  return '// Native schema declarations. Do not edit.\ndeclare module "@crystal/sdk" {\n' +
    dtos.trimEnd().split('\n').map(line => '  ' + line).join('\n') + '\n' + rows +
    '  export type ReadonlyJsonValue = null | boolean | number | string | readonly ReadonlyJsonValue[] | { readonly [key: string]: ReadonlyJsonValue };\n' +
    '  export interface StudyContext {\n    readonly inputsSnapshot: { readonly [key: string]: ReadonlyJsonValue };\n' + members(tree, '    ') + '\n  }\n  export interface CrystalDeveloperApi {\n' + host + '\n  }\n}\n';
}

export function generateNativeContracts(sourceRoot = root) {
  const inputs = {}, load = relative => {
    const bytes = readFileSync(path.join(sourceRoot, relative)); assert.ok(bytes.length <= 4 * 1024 * 1024);
    inputs[relative] = sha(bytes); return bytes;
  };
  const directory = 'packages/contracts/schemas/v1';
  const schemas = readdirSync(path.join(sourceRoot, directory)).sort().map(name => {
    assert.match(name, /^[A-Za-z][A-Za-z0-9]*\.schema\.json$/);
    const s = JSON.parse(load(directory + '/' + name));
    assert.match(s.title, /^[A-Z][A-Za-z0-9]*$/); assert.equal(s.$id, 'urn:crystal:v1:' + s.title);
    assert.equal(s.$schema, 'http://json-schema.org/draft-07/schema#'); return s;
  });
  const byId = new Map(schemas.map(s => [s.$id, s])); assert.equal(byId.size, schemas.length);
  for (const s of schemas) admitSchema(s, byId, true);
  const registry = JSON.parse(load('packages/contracts/registry.json'));
  load('packages/contracts/errors.json'); load('packages/contracts/units.json');
  load('scripts/generate-contracts-native.mjs');
  const runtime = load('packages/contracts/src/native-schema-runtime.mjs').toString('utf8');
  assert.ok(runtime.includes('export function createNativeValidators('));
  for (const m of registry.methods) assert.ok(byId.has(m.requestSchema) && byId.has(m.responseSchema), 'unresolved registry schema');
  for (const id of Object.values(registry.rowSchemas ?? {})) assert.ok(byId.has(id));
  const snapshot = registrySnapshot(registry, byId);
  const historical = JSON.parse(load('packages/contracts/generated/manifest.json'));
  assertNativeRegistryCompatible(historical.registrySnapshot, snapshot);
  const dtos = '// Native schema declarations. Do not edit.\n' + schemas.map(s => 'export type ' + s.title + ' = ' + typeOf(s) + ';').join('\n') + '\n';
  const exports = Object.fromEntries(schemas.map(s => ['validate' + s.title, s.$id]));
  const validator = '// Native schema interpreter and pinned schema catalogue. Do not edit.\n' +
    runtime.replace('export function createNativeValidators(', 'function createNativeValidators(') +
    '\nconst native = createNativeValidators(' + JSON.stringify(schemas) + ');\n' +
    Object.keys(exports).map(k => 'export const ' + k + ' = native.' + k + ';').join('\n') + '\n';
  const declarations = 'import type * as DTO from "./dtos.js";\n' +
    'export interface ValidationIssue { instancePath: string; schemaPath: string; keyword: string; params: Record<string, unknown>; message?: string; }\n' +
    'export type ContractValidator<T> = ((value: unknown) => value is T) & { errors?: ValidationIssue[] | null };\n' +
    schemas.map(s => 'export const validate' + s.title + ': ContractValidator<DTO.' + s.title + '>;').join('\n') + '\n';
  const files = { 'packages/contracts/generated/dtos.d.ts': dtos, 'packages/contracts/generated/validators.mjs': validator,
    'packages/contracts/generated/validators.d.mts': declarations, 'packages/sdk/generated/crystal.d.ts': sdk(dtos, registry, byId) };
  const manifest = { schemaVersion: 1, generator: 'crystal-native-schema-subset-v1', protocolVersion: registry.protocolVersion,
    sourceHashes: inputs, schemaCount: schemas.length, methodCount: registry.methods.length, validatorExports: exports, registrySnapshot: snapshot,
    outputHashes: Object.fromEntries(Object.entries(files).map(([name, content]) => [name, sha(content)])) };
  files['packages/contracts/generated/manifest.json'] = JSON.stringify(manifest, null, 2) + '\n';
  return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  assert.ok(args.length === 2 && args[0] === '--out', 'explicit isolated --out DIR required');
  // Only a new directory directly under the workspace's private .runtime is accepted.
  const privateRoot = realpathSync(path.resolve(root, '../.runtime'));
  const target = path.resolve(args[1]), parent = realpathSync(path.dirname(target));
  assert.ok(parent.startsWith(privateRoot + path.sep) || parent === privateRoot, 'output must be under private runtime');
  assert.ok(!existsSync(target), 'output directory must not already exist');
  const files = generateNativeContracts();
  mkdirSync(target);
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(target, relative); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, content, { flag: 'wx' });
  }
  console.log(JSON.stringify({ output: target, files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, sha(v)])) }));
}
