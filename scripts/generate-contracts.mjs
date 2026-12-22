import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const hash = value => createHash('sha256').update(value).digest('hex');
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const canonical = value => JSON.stringify(sortObject(value));
function sortObject(value) {
  if (Array.isArray(value)) return value.map(sortObject);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortObject(value[key])]));
  return value;
}

/** Existing defined contracts are immutable within a protocol version. Pending definitions may be completed. */
export function assertRegistryCompatible(previous, next) {
  assert.ok(previous && next && Number.isInteger(previous.protocolVersion) && Number.isInteger(next.protocolVersion));
  assert.ok(next.protocolVersion >= previous.protocolVersion, 'protocol version cannot decrease');
  if (next.protocolVersion > previous.protocolVersion) return;
  // Once a public row contract is published, its transitive schema is also protocol-bound.
  for (const [kind, binding] of Object.entries(previous.rowSchemas ?? {}))
    assert.equal(canonical(next.rowSchemas?.[kind]), canonical(binding), 'incompatible row schema: ' + kind);
  if (previous.rowPaging) assert.equal(canonical(next.rowPaging), canonical(previous.rowPaging), 'incompatible typed paging metadata');
  const methods = new Map(next.methods.map(method => [method.surface + ':' + method.name, method]));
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

/** Compare a generated mirror with checked-in output. Importing this module does not execute dependencies. */
export function checkOutputs(outputRoot, files) {
  const stale = [];
  for (const [relative, source] of Object.entries(files)) {
    const target = path.join(outputRoot, relative);
    if (!existsSync(target) || readFileSync(target, 'utf8') !== source) stale.push(relative);
  }
  for (const directory of ['packages/contracts/generated', 'packages/sdk/generated']) {
    const target = path.join(outputRoot, directory);
    if (!existsSync(target)) continue;
    for (const name of readdirSync(target)) {
      const relative = directory + '/' + name;
      if (!Object.hasOwn(files, relative)) stale.push(relative);
    }
  }
  assert.deepEqual(stale, [], 'stale generated contracts; regenerate on the approved hosted runner');
}

/** The reviewed JSON baseline must match before materializing or checking generated code. */
export function assertManifestMatches(outputRoot, files) {
  const name = 'packages/contracts/generated/manifest.json', target = path.join(outputRoot, name);
  assert.ok(existsSync(target) && readFileSync(target, 'utf8') === files[name],
    'missing or stale generated manifest baseline; use --out DIR on the approved hosted runner for a reviewed JSON manifest proposal');
}

export function loadInputs() {
  const directory = 'packages/contracts/schemas/v1';
  const inputs = {}, schemas = [];
  for (const name of readdirSync(path.join(root, directory)).sort()) {
    assert.match(name, /^[A-Za-z][A-Za-z0-9]*\.schema\.json$/);
    const relative = directory + '/' + name, bytes = readFileSync(path.join(root, relative));
    assert.ok(bytes.length <= 1024 * 1024, 'schema exceeds input limit');
    inputs[relative] = hash(bytes);
    const schema = JSON.parse(bytes);
    assert.match(schema.title, /^[A-Z][A-Za-z0-9]*$/);
    assert.equal(schema.$id, 'urn:crystal:v1:' + schema.title);
    schemas.push(schema);
  }
  const byId = new Map(schemas.map(schema => [schema.$id, schema]));
  assert.equal(byId.size, schemas.length, 'duplicate schema IDs');
  const refs = value => {
    if (!value || typeof value !== 'object') return;
    if (Object.hasOwn(value, '$ref')) assert.ok(byId.has(value.$ref), 'only checked-in root schema references are supported: ' + value.$ref);
    for (const next of Object.values(value)) refs(next);
  };
  for (const schema of schemas) refs(schema);
  for (const relative of ['packages/contracts/registry.json', 'packages/contracts/errors.json', 'packages/contracts/units.json',
    'package-lock.json', 'scripts/generate-contracts.mjs']) inputs[relative] = hash(readFileSync(path.join(root, relative)));
  const registry = readJson(path.join(root, 'packages/contracts/registry.json'));
  const allowedRows = byId.get('urn:crystal:v1:CollectionRef').properties.rowType.enum;
  for (const [kind, id] of Object.entries(registry.rowSchemas ?? {})) {
    assert.ok(allowedRows.includes(kind), 'unregistered collection row discriminator: ' + kind);
    assert.ok(byId.has(id), 'unresolved row schema: ' + kind);
  }
  if (registry.rowPaging) {
    const metadata = registry.rowPaging, method = registry.methods.find(method => method.surface === 'sdk' && method.name === metadata.method);
    assert.ok(method && method.contractStatus === 'defined' && method.parameterStyle === 'tuple' && method.execution === 'async');
    assert.equal(method.requestSchema, metadata.requestSchema); assert.equal(method.responseSchema, metadata.responseSchema);
    const collection = byId.get(metadata.collectionSchema), request = byId.get(metadata.requestSchema), response = byId.get(metadata.responseSchema);
    assert.ok(collection?.properties[metadata.rowTypeField] && response?.properties[metadata.rowsField]?.type === 'array');
    assert.ok(request?.items[0]?.$ref === metadata.collectionSchema && Number.isInteger(metadata.optionsArgumentIndex) && metadata.optionsArgumentIndex === 1 && request.items[metadata.optionsArgumentIndex]);
    assert.ok(Object.keys(registry.rowSchemas ?? {}).length > 0, 'typed paging requires authoritative row schemas');
  }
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
    // Conservative: even annotation changes to an established schema require review/versioning.
    // Hash whole schemas so property names such as "title" cannot be mistaken for annotations.
    return hash(canonical([...visited].sort().map(next => [next, byId.get(next)])));
  };
  const snapshot = { protocolVersion: registry.protocolVersion,
    ...(registry.rowSchemas ? { rowSchemas: Object.fromEntries(Object.entries(registry.rowSchemas).map(([kind, id]) => [kind, { schema: id, hash: schemaHash(id) }])) } : {}),
    ...(registry.rowPaging ? { rowPaging: registry.rowPaging } : {}),
    methods: registry.methods.map(method => ({
    name: method.name, surface: method.surface, parameterStyle: method.parameterStyle, execution: method.execution,
    contractStatus: method.contractStatus, requestSchema: method.requestSchema, responseSchema: method.responseSchema,
    requestHash: schemaHash(method.requestSchema), responseHash: schemaHash(method.responseSchema), units: method.units
  })).sort((a, b) => a.name.localeCompare(b.name, 'en')) };
  return { inputs, schemas, byId, registry, snapshot };
}

const rejectAll = schema => schema.not && Object.keys(schema.not).length === 0;
async function declarations(schemas, compile) {
  const rewrite = (value, atRoot = false) => {
    if (Array.isArray(value)) return value.map(next => rewrite(next));
    if (!value || typeof value !== 'object') return value;
    const result = Object.create(null);
    for (const [key, next] of Object.entries(value)) {
      if (key === '$schema' || key === '$id') continue;
      if (key === '$ref') result[key] = '#/definitions/Generated' + next.slice('urn:crystal:v1:'.length);
      else if (key === 'title' && atRoot) result[key] = 'Generated' + next;
      else result[key] = rewrite(next);
    }
    return result;
  };
  const accepted = schemas.filter(schema => !rejectAll(schema));
  const aggregate = { title: 'GeneratedDtoCatalogue', type: 'object', additionalProperties: false,
    properties: Object.fromEntries(accepted.map(schema => [schema.title, { $ref: '#/definitions/Generated' + schema.title }])),
    required: accepted.map(schema => schema.title),
    definitions: Object.fromEntries(accepted.map(schema => ['Generated' + schema.title, rewrite(schema, true)])) };
  const body = await compile(aggregate, 'GeneratedDtoCatalogue', { bannerComment: '',
    $refOptions: { resolve: { external: false } }, unreachableDefinitions: true,
    enableConstEnums: false, unknownAny: true, format: true });
  // Type aliases infer structural JSON compatibility. Preserve the compiler's exact
  // object members without recursively remapping recursive JsonValue definitions.
  const { default: ts } = await import('typescript');
  assert.equal(ts.version, '5.9.3');
  const parsed = ts.createSourceFile('dtos.d.ts', body, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  assert.deepEqual(parsed.parseDiagnostics, []);
  let dataBody = body;
  for (const node of [...parsed.statements].reverse()) {
    if (!ts.isInterfaceDeclaration(node)) continue;
    assert.ok(!node.heritageClauses?.length && !node.typeParameters?.length, 'unexpected generated interface inheritance');
    const start = node.getStart(parsed), text = node.getText(parsed);
    assert.match(text, /^export interface Generated[A-Za-z0-9_]+\s*\{/);
    const brace = body.indexOf('{', node.name.end);
    assert.ok(brace < node.end && body[node.end - 1] === '}');
    const alias = 'export type ' + node.name.text + ' = ' + body.slice(brace, node.end) + ';';
    dataBody = dataBody.slice(0, start) + alias + dataBody.slice(node.end);
  }
  return '// Generated from checked-in JSON Schemas. Do not edit.\n' + dataBody.trim() + '\n\n' + schemas.map(schema =>
    `export type ${schema.title} = ${rejectAll(schema) ? 'never' : `GeneratedDtoCatalogue[${JSON.stringify(schema.title)}]`};`).join('\n') + '\n';
}

export function sdkDeclaration(dtos, registry, byId) {
  const tree = Object.create(null);
  const signature = method => {
    const request = byId.get(method.requestSchema).title, response = byId.get(method.responseSchema).title;
    if (method.surface === 'sdk' && registry.rowPaging?.method === method.name) {
      const optionsIndex = registry.rowPaging.optionsArgumentIndex;
      return `{ <K extends keyof RowSchemaMap>(collection: TypedCollectionRef<K>, options: ${request}[${optionsIndex}]): Promise<TypedResultPage<K>>; (...args: ${request}): Promise<${response}>; }`;
    }
    const args = method.parameterStyle === 'tuple'
      ? (method.contractStatus === 'pending' ? `...args: [unavailable: ${request}]` : `...args: ${request}`)
      : `input: ${request}`;
    return `(${args}) => ${method.execution === 'guest_local' ? response : `Promise<${response}>`}`;
  };
  for (const method of registry.methods.filter(method => method.surface === 'sdk')) {
    let node = tree;
    const parts = method.name.split('.');
    for (const part of parts.slice(0, -1)) {
      assert.match(part, /^[a-zA-Z][a-zA-Z0-9]*$/);
      node = node[part] ??= Object.create(null);
      assert.ok(typeof node === 'object', 'SDK namespace collides with a method');
    }
    const name = parts.at(-1); assert.match(name, /^[a-zA-Z][a-zA-Z0-9]*$/);
    assert.ok(!Object.hasOwn(node, name), 'duplicate SDK member');
    node[name] = signature(method);
  }
  const members = (node, indent) => Object.keys(node).sort().map(name => typeof node[name] === 'string'
    ? `${indent}readonly ${name}: ${node[name]};`
    : `${indent}readonly ${name}: {\n${members(node[name], indent + '  ')}\n${indent}};`).join('\n');
  const host = registry.methods.filter(method => method.surface === 'host').sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .map(method => `  readonly ${JSON.stringify(method.name)}: ${signature(method)};`).join('\n');
  const paging = registry.rowPaging;
  const rows = paging ? '\n  export interface RowSchemaMap {\n' + Object.entries(registry.rowSchemas).sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([kind, id]) => `    readonly ${JSON.stringify(kind)}: ${byId.get(id).title};`).join('\n') + '\n  }\n' +
    `  export type TypedCollectionRef<K extends keyof RowSchemaMap> = Omit<${byId.get(paging.collectionSchema).title}, ${JSON.stringify(paging.rowTypeField)}> & { readonly ${JSON.stringify(paging.rowTypeField)}: K };\n` +
    `  export type TypedResultPage<K extends keyof RowSchemaMap> = Omit<${byId.get(paging.responseSchema).title}, ${JSON.stringify(paging.rowsField)}> & { readonly ${JSON.stringify(paging.rowsField)}: RowSchemaMap[K][] };\n` : '';
  return '// Generated ambient guest SDK declarations. No DOM or Node authority. Do not edit.\n' +
    'declare module "@crystal/sdk" {\n' + dtos.split('\n').map(line => '  ' + line).join('\n') +
    rows +
    '\n  export type ReadonlyJsonValue = null | boolean | number | string | readonly ReadonlyJsonValue[] | { readonly [key: string]: ReadonlyJsonValue };\n' +
    '\n  export interface StudyContext {\n    readonly inputsSnapshot: { readonly [key: string]: ReadonlyJsonValue };\n' + members(tree, '    ') + '\n  }\n' +
    '  export interface CrystalDeveloperApi {\n' + host.split('\n').map(line => '  ' + line).join('\n') + '\n  }\n}\n';
}

async function validators(schemas, Ajv, standalone, build) {
  const ajv = new Ajv({ strict: true, strictNumbers: true, allErrors: false, validateSchema: true,
    code: { source: true, esm: false, optimize: true } });
  for (const schema of schemas) ajv.addSchema(schema);
  const exports = Object.fromEntries(schemas.map(schema => ['validate' + schema.title, schema.$id]));
  const raw = standalone(ajv, exports);
  // Ajv's original standalone CJS and helper requires are bundled, never string-patched.
  const scratch = path.resolve(root, '.contract-generation');
  assert.equal(path.dirname(scratch), path.resolve(root));
  assert.ok(!existsSync(scratch), 'generation scratch directory already exists');
  mkdirSync(scratch);
  try {
    writeFileSync(path.join(scratch, 'standalone.cjs'), raw);
    writeFileSync(path.join(scratch, 'entry.mjs'), 'import validators from "./standalone.cjs";\n' +
      Object.keys(exports).map(name => `export const ${name} = validators.${name};`).join('\n') + '\n');
    const result = await build({ root, configFile: false, publicDir: false, logLevel: 'silent',
      build: { write: false, minify: false, sourcemap: false, target: 'es2022',
        commonjsOptions: { include: [/node_modules/, /\.contract-generation/] },
        lib: { entry: path.join(scratch, 'entry.mjs'), formats: ['es'], fileName: () => 'validators.mjs' },
        rolldownOptions: { output: { inlineDynamicImports: true } } } });
    const chunks = (Array.isArray(result) ? result : [result]).flatMap(output => output.output);
    assert.equal(chunks.length, 1, 'validators must be one self-contained module');
    assert.equal(chunks[0].type, 'chunk');
    return { source: '// Generated Ajv standalone validators; Vite bundles unchanged runtime helpers. Do not edit.\n' + chunks[0].code,
      exports };
  } finally { rmSync(scratch, { recursive: true }); }
}

async function generate() {
  assertHostedEnvironment(); assertNoRootExtensions(root);
  const tools = { ajv: '8.20.0', 'json-schema-to-typescript': '16.0.0', vite: '8.4.0' };
  for (const [name, version] of Object.entries(tools))
    assert.equal(readJson(path.join(root, 'node_modules', name, 'package.json')).version, version, 'generator tool must be pinned: ' + name);
  const [{ default: Ajv }, { default: standalone }, { compile }, { build }] = await Promise.all([
    import('ajv'), import('ajv/dist/standalone/index.js'), import('json-schema-to-typescript'), import('vite')]);
  const { inputs, schemas, byId, registry, snapshot } = loadInputs();
  const baseline = path.join(root, 'packages/contracts/generated/manifest.json');
  if (existsSync(baseline)) assertRegistryCompatible(readJson(baseline).registrySnapshot, snapshot);
  const dtos = await declarations(schemas, compile);
  const validator = await validators(schemas, Ajv, standalone, build);
  const declarationsSource = 'import type * as DTO from "./dtos.js";\n' +
    'export interface ValidationIssue { instancePath: string; schemaPath: string; keyword: string; params: Record<string, unknown>; message?: string; }\n' +
    'export type ContractValidator<T> = ((value: unknown) => value is T) & { errors?: ValidationIssue[] | null };\n' +
    schemas.map(schema => `export const validate${schema.title}: ContractValidator<DTO.${schema.title}>;`).join('\n') + '\n';
  const files = {
    'packages/contracts/generated/dtos.d.ts': dtos,
    'packages/contracts/generated/validators.mjs': validator.source,
    'packages/contracts/generated/validators.d.mts': declarationsSource,
    'packages/sdk/generated/crystal.d.ts': sdkDeclaration(dtos, registry, byId)
  };
  const manifest = { schemaVersion: 1, protocolVersion: registry.protocolVersion, generatorVersion: 1, tools,
    sourceHashes: inputs, schemaCount: schemas.length, methodCount: registry.methods.length,
    validatorExports: validator.exports, registrySnapshot: snapshot,
    outputHashes: Object.fromEntries(Object.entries(files).map(([name, source]) => [name, hash(source)])) };
  files['packages/contracts/generated/manifest.json'] = JSON.stringify(manifest, null, 2) + '\n';
  let total = 0;
  for (const source of Object.values(files)) {
    const bytes = Buffer.byteLength(source); assert.ok(bytes <= 4 * 1024 * 1024, 'generated file exceeds proposal limit'); total += bytes;
  }
  assert.ok(total <= 16 * 1024 * 1024, 'generated proposal exceeds total limit');
  return files;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log('Hosted only: node scripts/generate-contracts.mjs [--out DIR | --check]'); return;
  }
  assert.ok(args.length === 0 || args.length === 1 && args[0] === '--check' || args.length === 2 && args[0] === '--out', 'unknown generator arguments');
  const proposalRoot = args[0] === '--out' ? path.resolve(root, args[1]) : undefined;
  if (proposalRoot) assert.ok(proposalRoot.startsWith(path.resolve(root) + path.sep), 'proposal output must be a subdirectory of the repository');
  const files = await generate();
  if (!proposalRoot) assertManifestMatches(root, files);
  if (args[0] === '--check') checkOutputs(root, files);
  else {
    const destination = proposalRoot ?? root;
    for (const [relative, source] of Object.entries(files)) {
      // Default materialization never adopts or overwrites the reviewed baseline.
      if (!proposalRoot && relative === 'packages/contracts/generated/manifest.json') continue;
      const target = path.join(destination, relative); mkdirSync(path.dirname(target), { recursive: true }); writeFileSync(target, source);
    }
  }
  console.log(JSON.stringify({ generatedFiles: Object.fromEntries(Object.entries(files).map(([name, source]) => [name, { bytes: Buffer.byteLength(source), sha256: hash(source) }])) }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
