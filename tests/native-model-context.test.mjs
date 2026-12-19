import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const graph = new Map();
const owned = relative => /^(packages\/|tests\/models\/|tests\/models-rbf\/)/.test(relative)
  || relative === 'apps/web/src/tutorial.ts';
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held: ' + specifier);
    const url = new URL(specifier, context.parentURL);
    const target = path.resolve(fileURLToPath(url));
    const relative = path.relative(root, target).replaceAll('\\', '/');
    if (!owned(relative) || relative.split('/').includes('node_modules'))
      throw Error('Outside owned graph: ' + relative);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('node:')) return next(url, context);
    const target = path.resolve(fileURLToPath(url));
    const relative = path.relative(root, target).replaceAll('\\', '/');
    if (!owned(relative)) throw Error('Outside owned load: ' + relative);
    graph.set(relative, sha(readFileSync(target)));
    return next(url, context);
  },
});
after(() => {
  hook.deregister();
  if (process.env.CRYSTAL_NATIVE_MODEL_CONTEXT_EVIDENCE === '1')
    console.log('NATIVE_MODEL_CONTEXT_GRAPH ' + JSON.stringify(Object.fromEntries([...graph].sort(([a], [b]) => a.localeCompare(b)))));
});
const local = file => import(pathToFileURL(path.join(root, file)).href);
const hash = async text => sha(text);

test('manifest labels reject lexical placeholders without rewriting legitimate labels or opaque identities', async () => {
  const [{ fixture }, { parseManifest }] = await Promise.all([local('tests/models/fixtures.ts'), local('packages/models/src/manifest.ts')]);
  const f = await fixture(hash);
  for (const key of ['form', 'direction', 'dopingModel', 'measurementMethod']) {
    for (const value of ['unknown', ' UNKNOWN ', '\tUnspecified\n', ' unresolved ', ' missing ', ' INAPPLICABLE ', '   ']) {
      const raw = structuredClone(f.manifest); raw.domain.context[key] = value;
      assert.throws(() => parseManifest(raw), { code: 'VALIDATION_FAILED' });
      assert.equal(raw.domain.context[key], value);
    }
  }
  for (const value of ['none', 'intrinsic', 'unknown-method:v1', ' film ']) {
    const raw = structuredClone(f.manifest); raw.domain.context.form = value;
    assert.equal(parseManifest(raw).domain.context.form, value);
  }
  const raw = structuredClone(f.manifest);
  raw.domain.context.energyCorrectionId = 'missing'; raw.domain.context.energyCorrectionVersion = 'inapplicable';
  raw.domain.context.spectrumSHA256 = 'a'.repeat(64);
  assert.equal(parseManifest(raw).domain.context.energyCorrectionId, 'missing');
  raw.domain.context.spectrumSHA256 = ' ' + 'a'.repeat(64);
  assert.throws(() => parseManifest(raw), { code: 'VALIDATION_FAILED' });
});

test('actual native feature preparation abstains on unresolved context and preserves exact legitimate strings', async () => {
  const [{ fixture, candidate }, { prepareHypotheticalFeatures }, { ownedCatalogueContracts }, { RationalArithmetic }, { evaluateModel }] = await Promise.all([
    local('tests/models/fixtures.ts'), local('packages/models/src/features.ts'), local('packages/projects/src/owned-project-contracts.ts'),
    local('packages/core/src/rational.ts'), local('packages/models/src/coefficients.ts'),
  ]);
  const f = await fixture(hash, manifest => { manifest.domain.context.form = ' film '; manifest.domain.context.dopingModel = 'none'; });
  const model = await f.admit(), table = await f.authority.admitTable(f.tableText);
  const prepare = input => prepareHypotheticalFeatures(model, input, { contracts: ownedCatalogueContracts, arithmetic: new RationalArithmetic() }, table);
  const input = candidate(); input.context.form = ' film '; input.context.dopingModel = 'none';
  const before = JSON.stringify(input), prepared = await prepare(input);
  assert.equal(prepared.status, 'prepared'); assert.equal(prepared.context.form, ' film ');
  assert.equal((await evaluateModel(model, [prepared]))[0].status, 'predicted');
  assert.equal(JSON.stringify(input), before);
  for (const value of [' UNKNOWN ', ' missing ', 'inapplicable']) {
    const query = structuredClone(input); query.context.form = value;
    const result = await prepare(query);
    assert.equal(result.status, 'abstained'); assert.ok(result.reasons.includes('CONTEXT_UNRESOLVED'));
    assert.equal(query.context.form, value);
  }
  const different = structuredClone(input); different.context.form = 'film';
  assert.ok((await prepare(different)).reasons.includes('CONTEXT_INCOMPATIBLE_OR_MISSING'));
});

test('existing manifest and feature boundary cases retain their contracts', async () => {
  const [{ runManifestChecks }, { runFeatureChecks }, { ownedCatalogueContracts }, { RationalArithmetic }] = await Promise.all([
    local('tests/models/manifest.test.ts'), local('tests/models/features.test.ts'),
    local('packages/projects/src/owned-project-contracts.ts'), local('packages/core/src/rational.ts'),
  ]);
  const names = [], observe = async (name, work) => { await work(); names.push(name); };
  await runManifestChecks(hash, observe);
  await runFeatureChecks(hash, { contracts: ownedCatalogueContracts, createArithmetic: () => new RationalArithmetic() }, observe);
  assert.ok(names.length > 20); console.log('MODEL_CONTEXT_EXISTING_GROUPS ' + names.length);
});


