import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateNativeContracts } from '../scripts/generate-contracts-native.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const files = generateNativeContracts();
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-candidate-'));
const validator = path.join(temporary, 'validators.mjs');
writeFileSync(validator, files['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held');
    const target = path.resolve(fileURLToPath(new URL(specifier, context.parentURL)));
    if (target === path.join(root, 'packages/contracts/generated/validators.mjs'))
      return { url: pathToFileURL(validator).href, shortCircuit: true };
    if (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules')) throw Error('Outside owned graph');
    return next(specifier, context);
  }
});
after(() => { hook.deregister(); unlinkSync(validator); rmdirSync(temporary); });
const local = p => import(pathToFileURL(path.join(root, p)).href);
const sha = value => createHash('sha256').update(value).digest('hex');

test('native candidate selection retains source lineage and rejects caller authority', async t => {
  let phase = 'IMPORT';
  try {
  let network = 0;
  t.mock.method(globalThis, 'fetch', () => { network++; throw Error('Unexpected network'); });
  const sdk = await local('packages/sdk/src/candidate-proposals.ts');
  const service = await local('packages/chains/src/candidate-proposal-service.ts');
  const sourcePath = path.join(root, 'packages/candidates/reference/jvasp-8555.json');
  const original = readFileSync(sourcePath);
  const source = JSON.parse(original.toString('utf8'));
  phase = 'ADMISSION';
  const choices = await sdk.declaredCandidateChoices();
  assert.deepEqual(choices[0].pin, source.pin);
  const request = { parentId: choices[0].parentId, policyId: choices[0].policyId,
    runId: 'run:qualification', seed: 'seed:qualification', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  phase = 'GENERATION';
  const result = await sdk.runDeclaredCandidateProposal(request);
  phase = 'PARITY';
  assert.deepEqual(result, await service.runDeclaredCandidateProposal(request));
  phase = 'LINEAGE';
  assert.deepEqual(result.batch.parentPrototype, source.prototype);
  assert.deepEqual(result.batch.policy, source.policy);
  assert.deepEqual(result.operatorReceipt, {
    operator: 'candidate-substitution@1', inputPort: 'candidate-selection@1', outputPort: 'hypothetical-batch@1',
    method: 'ordered-whole-site-substitution-v1', parentId: request.parentId, policyId: request.policyId,
    prototypeSHA256: source.pin.prototypeSHA256, policySHA256: source.pin.policySHA256,
    geometry: 'hypothetical-unrelaxed', scientificQualification: false,
  });
  assert.equal(result.batch.accounting.unchangedSource, 1);
  assert.equal(result.batch.candidates.length, 1);
  const candidate = result.batch.candidates[0];
  assert.equal(candidate.geometryStatus, 'hypothetical_unrelaxed');
  assert.deepEqual(candidate.structure.lattice, source.prototype.structure.lattice);
  assert.deepEqual(candidate.structure.sites.map(site => site.fractional), source.prototype.structure.sites.map(site => site.fractional));
  assert.deepEqual(candidate.structure.sites.map(site => site.species[0].element), ['K', 'Cl']);
  assert.deepEqual(candidate.inheritedProperties, []);
  assert.equal(candidate.generation.parent.prototypeSHA256, source.pin.prototypeSHA256);
  phase = 'INVALID_REQUEST';
  for (const bad of [{ ...request, parentId: 'unknown' }, { ...request, policyId: 'unknown' },
    { ...request, budget: { ...request.budget, maxSiteVisits: 5 } }])
    await assert.rejects(() => sdk.runDeclaredCandidateProposal(bad), { code: 'VALIDATION_FAILED' });
  await assert.rejects(() => sdk.runDeclaredCandidateProposal({ ...request, prototype: source.prototype }), { code: 'SERIALIZATION_INVALID' });
  const limited = await sdk.runDeclaredCandidateProposal({ ...request, budget: { ...request.budget, maxSiteVisits: 1 } });
  assert.equal(limited.batch.accounting.stop, 'site-budget');
  assert.equal(limited.batch.candidates.length, 0);
  phase = 'CANCELLATION';
  const cancelled = new AbortController(); cancelled.abort();
  await assert.rejects(() => sdk.runDeclaredCandidateProposal(request, cancelled.signal), { code: 'CANCELLED' });
  const pending = new AbortController();
  const running = sdk.runDeclaredCandidateProposal(request, pending.signal);
  queueMicrotask(() => pending.abort());
  await assert.rejects(() => running, { code: 'CANCELLED' });
  assert.equal(network, 0);
  assert.equal(sha(readFileSync(sourcePath)), sha(original));
  if (process.env.CRYSTAL_CANDIDATE_EVIDENCE)
    writeFileSync(process.env.CRYSTAL_CANDIDATE_EVIDENCE, JSON.stringify(result), { flag: 'wx' });
  } catch (error) { console.error('CANDIDATE_TEST_PHASE ' + phase); throw error; }
});
