import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { documentationFiles } from './site-documentation.mjs';
const json = file => JSON.parse(readFileSync(file));
const registry = json('packages/contracts/registry.json');
const schemas = readdirSync('packages/contracts/schemas/v1').map(name => json('packages/contracts/schemas/v1/' + name));
const fixture = { identity: { sourceCommit: 'a'.repeat(40), releaseId: 'test:documentation', sdkVersion: 'test', runtimeVersion: 'test' }, profile: 'r0', registry, schemas,
  sdk: '// First-party documentation test placeholder; no compiled SDK acquired.\n', errors: json('packages/contracts/errors.json'), units: json('packages/contracts/units.json'),
  packs: json('packages/data/published-packs.json'), host: null, example: '// Synthetic study placeholder.\n', inputs: {} };
test('published documentation has complete schema references and only base-relative links', () => {
  const files = documentationFiles(fixture), api = JSON.parse(files.get('sdk/v1/api.json'));
  assert.equal(api.methods.length, registry.methods.length);
  for (const method of api.methods) {
    assert.ok(files.has('docs/methods/' + method.name + '.txt'));
    for (const id of [method.requestSchema, method.responseSchema]) assert.ok(files.has('schemas/v1/' + id.slice('urn:crystal:v1:'.length) + '.schema.json'));
  }
  const manifest = JSON.parse(files.get('agent-manifest.json'));
  for (const url of Object.values(manifest.documents)) assert.ok(files.has(url));
  for (const example of manifest.examples) { assert.ok(files.has(example.source)); assert.ok(files.has(example.inputs)); }
  for (const [, text] of files) assert.ok(!/(?:href|src)="\/(?!\/)/.test(text));
  assert.equal(manifest.automation.status, 'unavailable');
  assert.equal(manifest.headless.url, 'headless/index.html');
  assert.equal(manifest.headless.status, 'unavailable');
  assert.equal(manifest.headless.requiresNativeR1, true);
  assert.equal(manifest.modelManifests.length, 0);
  assert.match(files.get('docs/agent-guide.txt'), /public JSON console\/API is unavailable/);
});

test('minimal entry metadata follows only the explicit native documentation profile', () => {
  const source = { ...fixture, profile: 'r1', host: { status: 'implemented', methods: ['getCapabilities'], limits: {}, retention: {} } };
  const files = documentationFiles(source), manifest = JSON.parse(files.get('agent-manifest.json'));
  assert.equal(manifest.headless.status, 'available');
  assert.equal(manifest.headless.renderStatus, 'not_requested');
  assert.equal(manifest.headless.url, 'headless/index.html');
  assert.match(files.get('docs/agent-guide.txt'), /no automatic study/);
  for (const base of ['https://example.invalid/crystal-developer/', 'https://example.invalid/']) {
    assert.equal(new URL(manifest.headless.url, base).href, base + 'headless/index.html');
  }
  assert.ok(!Object.hasOwn(manifest, 'scientificAcceptance') && !Object.hasOwn(manifest, 'CD052Accepted'));
});
test('documentation refuses uncontrolled paths and missing build identities', () => {
  assert.throws(() => documentationFiles({ ...fixture, identity: { ...fixture.identity, sourceCommit: 'invalid' } }));
  assert.throws(() => documentationFiles({ ...fixture, registry: { ...registry, methods: [{ ...registry.methods[0], name: '../bad' }] } }));
  assert.throws(() => documentationFiles({ ...fixture, schemas: [{ ...schemas[0], title: '../bad' }] }));
});
