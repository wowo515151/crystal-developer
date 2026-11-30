import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { inspectJson } from '../packages/contracts/src/json.ts';

const report = { schema: 1, task: 'CD-009', kind: 'serialized-contract-check',
  state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  startedAt: new Date().toISOString(), checks: [], limitations: [
    'DTO/schema checks are not service implementation, handle authorization or scientific validation.',
    'All capabilities remain unavailable until implementation and observed validation exist.'
  ] };
const directory = 'contracts-evidence';
const save = () => { mkdirSync(directory, { recursive: true }); writeFileSync(path.join(directory, 'report.json'), JSON.stringify(report, null, 2) + '\n'); };
const sha = value => createHash('sha256').update(value).digest('hex');
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: Ajv } = await import('ajv');
  const ajv = new Ajv({ strict: true, allErrors: false, strictNumbers: true, validateSchema: true });
  const folder = 'packages/contracts/schemas/v1';
  const files = readdirSync(folder).filter(name => name.endsWith('.schema.json')).sort();
  const schemaById = new Map();
  report.schemaHashes = {};
  for (const name of files) {
    const bytes = readFileSync(path.join(folder, name)); const schema = JSON.parse(bytes);
    inspectJson(schema); assert.equal(schema.$schema, 'http://json-schema.org/draft-07/schema#');
    assert.ok(!schemaById.has(schema.$id)); schemaById.set(schema.$id, schema);
    report.schemaHashes[name] = sha(bytes);
    try { ajv.addSchema(schema); } catch (error) { throw new Error('Schema ' + name + ': ' + error.message, { cause: error }); }
  }
  for (const id of schemaById.keys()) assert.equal(typeof ajv.getSchema(id), 'function', 'schema did not compile: ' + id);
  report.schemasCompiled = files.length;
  const registryBytes = readFileSync('packages/contracts/registry.json');
  const registry = JSON.parse(registryBytes); report.registrySHA256 = sha(registryBytes);
  assert.ok(ajv.getSchema('urn:crystal:v1:MethodRegistry')(registry), JSON.stringify(ajv.errors));
  const names = new Set(); const errors = JSON.parse(readFileSync('packages/contracts/errors.json', 'utf8'));
  for (const method of registry.methods) {
    const key = method.surface + ':' + method.name; assert.ok(!names.has(key), 'duplicate method'); names.add(key);
    assert.ok(schemaById.has(method.requestSchema) && schemaById.has(method.responseSchema), 'unresolved method schema');
    for (const code of method.errorCodes) assert.ok(Object.hasOwn(errors.codes, code), 'unknown error code');
    assert.equal(method.parameterStyle, method.surface === 'sdk' ? 'tuple' : 'object');
    if (method.contractStatus === 'pending') {
      assert.notEqual(method.availability, 'implemented', 'pending contract cannot be implemented');
      assert.equal(ajv.getSchema(method.requestSchema)([]), false, 'pending method accepted input');
      assert.equal(ajv.getSchema(method.responseSchema)(null), false, 'pending method fabricated result');
    }
  }
  assert.ok(registry.methods.some(value => value.phase === 'R2' && value.availability === 'unavailable'));
  if (process.argv.includes('--require-complete')) {
    assert.equal(registry.methods.filter(value => value.contractStatus !== 'defined' || value.availability !== 'implemented').length, 0, 'required capabilities incomplete');
  }
  report.registry = { total: registry.methods.length, defined: registry.methods.filter(value => value.contractStatus === 'defined').length,
    pending: registry.methods.filter(value => value.contractStatus === 'pending').length,
    implemented: registry.methods.filter(value => value.availability === 'implemented').length };
  const check = (label, name, value, expected) => {
    inspectJson(value);
    const validate = ajv.getSchema('urn:crystal:v1:' + name);
    assert.ok(validate, 'missing schema ' + name);
    const actual = validate(value);
    report.checks.push({ label, schema: name, expected, actual, errors: actual ? [] : structuredClone(validate.errors) });
    save(); assert.equal(actual, expected, label);
  };
  const h = 'a'.repeat(64);
  const diagnostic = { code: 'TS2322', severity: 'error', message: 'Synthetic type diagnostic', evidenceIds: [] };
  check('source exact revision/hash fields', 'SourceSnapshot', { documentId: 'document:fixture', revision: 1, source: '', hash: h }, true);
  check('source revision rejects negative', 'SourceSnapshot', { documentId: 'document:fixture', revision: -1, source: '', hash: h }, false);
  check('source extra property refused', 'SourceSnapshot', { documentId: 'document:fixture', revision: 1, source: '', hash: h, hiddenAuthority: true }, false);
  const handle = { id: 'rows:fixture', runId: 'run:fixture', rowType: 'material', count: 0 };
  check('run owner required on collection', 'CollectionRef', handle, true);
  const missingOwner = { ...handle }; delete missingOwner.runId;
  check('owner omission refused', 'CollectionRef', missingOwner, false);
  check('unknown row discriminator refused', 'CollectionRef', { ...handle, rowType: 'arbitrary-host-object' }, false);
  check('unknown value explicitly tagged', 'UnknownNumber', { status: 'unknown', reasons: ['No compatible evidence'] }, true);
  check('unknown is not favorable zero', 'UnknownNumber', { status: 'unknown', value: 0 }, false);
  check('financial decimal stays string', 'DecimalString', '123.4500', true);
  check('binary float not financial wire type', 'DecimalString', 123.45, false);
  const provenance = { origin: 'synthetic_fixture', extraction: 'direct_record', review: 'validated_schema', phaseMatch: 'exact',
    sources: [], methodId: 'method:fixture', methodVersion: '1', inputIds: [], limitations: ['Synthetic fixture only'] };
  const structure = { id: 'structure:fixture', kind: 'structure', phaseId: 'phase:fixture',
    lattice: { vectors: [[5.64, 0, 0], [0, 5.64, 0], [0, 0, 5.64]], unit: 'angstrom', convention: 'row_vectors' },
    sites: [{ id: 'site:Na', fractional: [0, 0, 0], species: [{ element: 'Na', occupancy: 1 }] }], periodic: [true, true, true],
    symmetry: { name: 'P 1', expanded: true }, provenance };
  check('expanded structure/lattice convention', 'Structure', structure, true);
  check('unregistered lattice unit refused', 'Structure', { ...structure, lattice: { ...structure.lattice, unit: 'bohr' } }, false);
  const badOccupancy = structuredClone(structure); badOccupancy.sites[0].species[0].occupancy = 2;
  check('occupancy range enforced', 'Structure', badOccupancy, false);
  const bridge = { protocolVersion: 1, runId: 'run:fixture', requestId: 'request:fixture', method: 'materials.get',
    arguments: [{ id: 'structure:fixture' }], capabilityToken: h };
  check('trusted bridge envelope shape', 'BridgeRequest', bridge, true);
  check('host controller method not guest capability', 'BridgeRequest', { ...bridge, method: 'setSource' }, false);
  check('guest-local RNG not bridge method', 'BridgeRequest', { ...bridge, method: 'random' }, false);
  check('wrong protocol refused', 'BridgeRequest', { ...bridge, protocolVersion: 2 }, false);
  check('diagnostic shape', 'Diagnostic', diagnostic, true);
  check('structured error', 'ProtocolError', { code: 'VALIDATION_FAILED', message: 'Synthetic rejection', diagnostics: [diagnostic] }, true);
  check('defined get material arguments', 'MaterialsGetArguments', [{ id: 'structure:fixture' }], true);
  check('arbitrary native callback argument refused', 'MaterialsGetArguments', [{ id: 'structure:fixture', callback: 'function(){}' }], false);
  check('extra positional argument refused', 'MaterialsGetArguments', [{ id: 'structure:fixture' }, 'extra'], false);
  check('guest RNG accepts no arguments', 'RandomArguments', [], true);
  check('guest RNG rejects arguments', 'RandomArguments', [1], false);
  check('small authored table', 'ViewTableArguments', [{ id: 'view:fixture', data: { rows: [{ sites: 2 }] } }], true);
  check('arbitrary raw row array not table contract', 'ViewTableArguments', [{ id: 'view:fixture', data: [{ sites: 2 }] }], false);
  for (const value of [NaN, Infinity, 1n, new Map(), { bad: undefined }]) {
    assert.throws(() => inspectJson(value)); report.checks.push({ label: 'non-JSON rejected before recursive validation', actual: true });
  }
  const test = spawnSync(process.execPath, ['--test', 'tests/contracts/json-guard.test.ts'], { encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024 });
  report.wireGuardTests = { exitCode: test.status, stdout: test.stdout, stderr: test.stderr };
  assert.equal(test.status, 0, 'wire guard tests failed');
  report.state = 'succeeded'; report.finishedAt = new Date().toISOString(); save();
} catch (error) {
  report.state = 'failed'; report.failure = { message: error.message, stack: error.stack, at: new Date().toISOString() }; save();
  console.error(error); process.exitCode = 1;
}
