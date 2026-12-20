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

test('both reviewed source parents retain exact lineage and reject invalid authority', async t => {
  let phase = 'IMPORT';
  try {
    let network = 0;
    t.mock.method(globalThis, 'fetch', () => { network++; throw Error('Unexpected network'); });
    const sdk = await local('packages/sdk/src/candidate-proposals.ts');
    const service = await local('packages/chains/src/candidate-proposal-service.ts');
    const { ProposalAuthority } = await local('packages/candidates/src/proposals.ts');
    const { ownedCatalogueContracts } = await local('packages/projects/src/owned-project-contracts.ts');
    const choices = await sdk.declaredCandidateChoices();
    assert.deepEqual(choices.map(c => c.parentId), ['JVASP-8555', 'JVASP-5']);
    const results = {};
    for (const [id, file, policy, visits, expected] of [
      ['JVASP-8555', 'jvasp-8555.json', 'policy:JVASP-8555-Na-K', 4, ['K','Cl']],
      ['JVASP-5', 'jvasp-5.json', 'policy:JVASP-5-Ti-Zr', 12, ['Zr','Zr','O','O','O','O']]]) {
      phase = 'SOURCE';
      const sourcePath = path.join(root, 'packages/candidates/reference', file);
      const original = readFileSync(sourcePath), source = JSON.parse(original.toString('utf8'));
      const choice = choices.find(c => c.parentId === id);
      assert.deepEqual(choice.pin, source.pin); assert.equal(choice.policyId, policy);
      const request = { parentId: id, policyId: policy, runId: 'run:qualification', seed: 'seed:qualification',
        budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: visits } };
      phase = 'GENERATION';
      const result = await sdk.runDeclaredCandidateProposal(request);
      assert.deepEqual(result, await service.runDeclaredCandidateProposal(request));
      phase = 'LINEAGE';
      assert.deepEqual(result.batch.parentPrototype, source.prototype); assert.deepEqual(result.batch.policy, source.policy);
      assert.equal(result.batch.accounting.unchangedSource, 1); assert.equal(result.batch.accounting.retained, 1);
      assert.equal(result.batch.accounting.visitedTuples, 2); assert.equal(result.batch.accounting.siteVisits, visits);
      assert.equal(result.batch.candidates.length, 1); assert.equal(result.scientificQualification, false);
      const candidate = result.batch.candidates[0];
      assert.equal(candidate.geometryStatus, 'hypothetical_unrelaxed');
      assert.deepEqual(candidate.structure.lattice, source.prototype.structure.lattice);
      assert.deepEqual(candidate.structure.sites.map(s => s.fractional), source.prototype.structure.sites.map(s => s.fractional));
      assert.deepEqual(candidate.structure.sites.map(s => s.species[0].element), expected);
      assert.deepEqual(candidate.inheritedProperties, []);
      assert.equal(candidate.generation.parent.prototypeSHA256, source.pin.prototypeSHA256);
      assert.equal(candidate.generation.parent.policySHA256, source.pin.policySHA256);
      const owner = new ProposalAuthority([source.pin], { contracts: ownedCatalogueContracts, Fraction: undefined,
        hash: async text => sha(text), yieldControl: async () => {} });
      const altered = structuredClone(source.prototype); altered.structure.sites[0].fractional[0] = 0.123;
      await assert.rejects(() => owner.admit(altered, source.policy), { code: 'PROTOTYPE_NOT_ADMITTED' });
      const changedPolicy = structuredClone(source.policy); changedPolicy.groups[0].allowedElements.push('Li');
      await assert.rejects(() => owner.admit(source.prototype, changedPolicy), { code: 'PROTOTYPE_NOT_ADMITTED' });
      if (id === 'JVASP-8555') {
        const prior = JSON.parse(readFileSync(path.join(root, 'docs/verification/candidate-proposals-native-20261220.json'), 'utf8'));
        assert.equal(sha(JSON.stringify(result)), prior.result.resultSHA256);
      }
      phase = 'INVALID_REQUEST';
      for (const bad of [{ ...request, parentId: 'unknown' }, { ...request, policyId: 'unknown' },
        { ...request, policyId: id === 'JVASP-8555' ? 'policy:JVASP-5-Ti-Zr' : 'policy:JVASP-8555-Na-K' },
        { ...request, budget: { ...request.budget, maxSiteVisits: visits + 1 } }])
        await assert.rejects(() => sdk.runDeclaredCandidateProposal(bad), { code: 'VALIDATION_FAILED' });
      await assert.rejects(() => sdk.runDeclaredCandidateProposal({ ...request, prototype: source.prototype }), { code: 'SERIALIZATION_INVALID' });
      const cancelled = new AbortController(); cancelled.abort();
      await assert.rejects(() => sdk.runDeclaredCandidateProposal(request, cancelled.signal), { code: 'CANCELLED' });
      assert.equal(sha(readFileSync(sourcePath)), sha(original));
      results[id] = result;
    }
    assert.equal(network, 0);
    if (process.env.CRYSTAL_CANDIDATE_EVIDENCE)
      writeFileSync(process.env.CRYSTAL_CANDIDATE_EVIDENCE, JSON.stringify(results), { flag: 'wx' });
  } catch (error) { console.error('CANDIDATE_TEST_PHASE ' + phase); throw error; }
});
