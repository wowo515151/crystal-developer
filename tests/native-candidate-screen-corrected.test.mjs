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

test('corrected native candidate screen retains bounded scope', async () => {
  let phase = 'IMPORT';
  try {
    let network = 0;
    const sdk = await local('packages/sdk/src/candidate-proposals.ts');
    const service = await local('packages/chains/src/candidate-proposal-service.ts');
    const { CandidateScreenAuthority } = await local('packages/candidates/src/screen.ts');
    const { ownedCatalogueContracts } = await local('packages/projects/src/owned-project-contracts.ts');
    const sourcePaths = ['packages/candidates/reference/jvasp-8555.json', 'packages/candidates/reference/jvasp-5.json'];
    const originals = sourcePaths.map(p => sha(readFileSync(path.join(root, p))));
    const previousFetch = globalThis.fetch;
    globalThis.fetch = () => { network++; throw Error('Unexpected network'); };
    try {
      const choices = await sdk.declaredCandidateChoices();
      assert.equal(choices.length, 2);
      for (const [index, choice] of choices.entries()) {
        phase = 'SCREEN';
        const request = { parentId: choice.parentId, policyId: choice.policyId,
          runId: 'run:qualification', seed: 'seed:qualification',
          budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: index ? 12 : 4 } };
        const result = await sdk.runDeclaredCandidateScreen(request);
        assert.deepEqual(result, await service.runDeclaredCandidateScreen(request));
        const proposal = await sdk.runDeclaredCandidateProposal(request);
        const screen = result.screening, decision = screen.decisions[0], candidate = screen.batch.candidates[0];
        phase = 'SCOPE';
        assert.deepEqual(screen.batch, proposal.batch);
        assert.equal(result.scientificQualification, false);
        assert.equal(screen.decisions.length, 1);
        assert.equal(screen.referenceKind, 'reviewed-reference-snapshot');
        assert.equal(screen.reference.entries.length, 2);
        assert.equal(screen.oxidationSHA256, '7cda96cbb2d2bed457be1d6ef38114186b59b95a4a5a15d18d5618797dd4f6e0');
        assert.equal(decision.geometry, 'clear-in-supported-screen');
        assert.equal(decision.charge.status, 'balanced');
        assert.equal(decision.charge.netOrderedCellCharge, 0);
        assert.equal(decision.charge.heuristicOnly, true);
        assert.equal(decision.referenceComparison.status, 'not-found-in-searched-reference-scope');
        assert.equal(decision.referenceComparison.completeEquivalence, 'unknown');
        assert.equal(decision.modelApplicability.status, 'not-evaluated');
        assert.equal(decision.evaluationDisposition, 'abstained');
        assert.deepEqual(decision.inheritedProperties, []);
        assert.equal(candidate.geometryStatus, 'hypothetical_unrelaxed');
        assert.deepEqual(candidate.inheritedProperties, []);
        assert.deepEqual(candidate.structure.lattice, screen.batch.parentPrototype.structure.lattice);
        assert.deepEqual(candidate.structure.sites.map(s => s.fractional), screen.batch.parentPrototype.structure.sites.map(s => s.fractional));
        phase = 'REJECTION';
        const empty = new CandidateScreenAuthority([], { contracts: ownedCatalogueContracts, hash: async value => sha(JSON.stringify(value)), Fraction: undefined, yieldControl: async () => {} });
        await assert.rejects(() => empty.screen({}, JSON.parse(JSON.stringify(screen.batch)), {}), { code: 'PROTOTYPE_NOT_ADMITTED' });
        await assert.rejects(() => empty.admitReference(screen.reference, screen.oxidationPolicy), { code: 'REFERENCE_NOT_ADMITTED' });
        await assert.rejects(() => sdk.runDeclaredCandidateScreen({ ...request, oxidationPolicy: {} }), { code: 'VALIDATION_FAILED' });
        await assert.rejects(() => sdk.runDeclaredCandidateScreen({ ...request, policyId: choices[1-index].policyId }), { code: 'VALIDATION_FAILED' });
        const limited = await sdk.runDeclaredCandidateScreen({ ...request, budget: { ...request.budget, maxSiteVisits: 1 } });
        assert.equal(limited.screening.decisions.length, 0);
        assert.equal(limited.screening.batch.accounting.stop, 'site-budget');
        const cancelled = new AbortController(); cancelled.abort();
        await assert.rejects(() => sdk.runDeclaredCandidateScreen(request, cancelled.signal), { code: 'CANCELLED' });
      }
      assert.equal(network, 0);
      assert.deepEqual(sourcePaths.map(p => sha(readFileSync(path.join(root, p)))), originals);
    } finally { globalThis.fetch = previousFetch; }
  } catch (error) { console.error('CANDIDATE_SCREEN_PHASE ' + phase); throw error; }
});
