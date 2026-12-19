import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { hostMethods } from '../apps/headless/src/automation-profile.mjs';

const json = async path => JSON.parse(await readFile(new URL('../' + path, import.meta.url), 'utf8'));
test('shared study source contracts bind the SDK tuple and host request to the same identity', async () => {
  const registry = await json('packages/contracts/registry.json');
  const request = await json('packages/contracts/schemas/v1/SharedStudyReadRequest.schema.json');
  const tuple = await json('packages/contracts/schemas/v1/SharedStudyReadArguments.schema.json');
  const command = await json('packages/contracts/schemas/v1/HostCommand.schema.json');
  const profile = await json('apps/headless/src/sdk-profiles.json');
  const sdk = registry.methods.filter(row => row.surface === 'sdk' && row.name === 'studies.read');
  const host = registry.methods.filter(row => row.surface === 'host' && row.name === 'readSharedMaterialStudy');
  assert.equal(sdk.length, 1); assert.equal(host.length, 1);
  assert.equal(sdk[0].requestSchema, tuple.$id); assert.equal(host[0].requestSchema, request.$id);
  assert.equal(tuple.items[0].$ref, request.$id);
  assert.equal(sdk[0].responseSchema, 'urn:crystal:v1:JsonRecord'); assert.equal(host[0].responseSchema, sdk[0].responseSchema);
  assert.deepEqual(request.required, ['projectId', 'expectedRevision', 'bindingSHA256']);
  assert.equal(request.additionalProperties, false);
  assert.equal(request.properties.projectId.$ref, 'urn:crystal:v1:Identifier');
  assert.equal(request.properties.bindingSHA256.$ref, 'urn:crystal:v1:Hash');
  assert.ok(profile.r1.includes('studies.read')); assert.ok(hostMethods.includes('readSharedMaterialStudy'));
  assert.ok(command.properties.method.enum.includes('readSharedMaterialStudy'));
});
