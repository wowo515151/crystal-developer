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

test('issued KCl contextual analog retains source and limits', async () => {
  const sdk = await local('packages/sdk/src/kcl-crystallization-analog.ts');
  const proposals = await local('packages/sdk/src/candidate-proposals.ts');
  const { dispatchKclCrystallizationAnalogAgent: agent } = await local('packages/sdk/src/kcl-crystallization-analog-agent.mjs');
  const request = { parentId: 'JVASP-8555', policyId: 'policy:JVASP-8555-Na-K',
    runId: 'run:qualification', seed: 'seed:qualification',
    budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const sourcePath = path.join(root, 'packages/candidates/reference/kcl-confined-evaporation-analog.json');
  const original = readFileSync(sourcePath);
  const proposal = await proposals.runDeclaredCandidateProposal(request);
  const candidate = proposal.batch.candidates[0];
  const result = sdk.describeIssuedKclCrystallizationAnalog(proposal, candidate.id);
  assert.deepEqual(result, await sdk.runDeclaredKclCrystallizationContext(request));
  assert.equal(result.candidateId, candidate.id);
  assert.equal(result.status, 'conditional-analog-only');
  assert.equal(result.geometryStatus, 'hypothetical_unrelaxed');
  assert.equal(result.source.doi, '10.1038/srep30856');
  assert.equal(result.source.license, 'CC BY 4.0');
  assert.equal(result.source.authors.length, 3);
  assert.equal(result.observation.temperatureC, 21);
  assert.equal(result.observation.kclOnsetSaturationRatio, 1.22);
  assert.equal(result.observation.independentPhaseMeasurement, null);
  assert.equal(result.limits.acceptedYield, null);
  assert.equal(result.limits.quantitativePhasePurity, null);
  assert.equal(result.limits.physicalQualification, false);
  assert.equal(result.terminalTemplateAdmission, false);
  assert.throws(() => sdk.describeIssuedKclCrystallizationAnalog(JSON.parse(JSON.stringify(proposal)), candidate.id), { code: 'VALIDATION_FAILED' });
  assert.throws(() => sdk.describeIssuedKclCrystallizationAnalog(proposal, 'unknown'), { code: 'VALIDATION_FAILED' });
  const other = await proposals.runDeclaredCandidateProposal({ ...request, parentId: 'JVASP-5', policyId: 'policy:JVASP-5-Ti-Zr', budget: { ...request.budget, maxSiteVisits: 12 } });
  assert.throws(() => sdk.describeIssuedKclCrystallizationAnalog(other, other.batch.candidates[0].id), { code: 'VALIDATION_FAILED' });
  await assert.rejects(() => sdk.runDeclaredKclCrystallizationContext({ ...request, parentId: 'JVASP-5', policyId: 'policy:JVASP-5-Ti-Zr' }), { code: 'VALIDATION_FAILED' });
  const command = { protocolVersion: 1, requestId: 'request:qualification', method: 'materials.kclCrystallization.context', arguments: [request] };
  const response = JSON.parse(await agent(JSON.stringify(command)));
  assert.equal(response.ok, true);
  assert.deepEqual(response.value, result);
  const rejected = JSON.parse(await agent(JSON.stringify({ ...command, arguments: [{ ...request, proposal }] })));
  assert.equal(rejected.ok, false);
  const cancelled = new AbortController(); cancelled.abort();
  await assert.rejects(() => sdk.runDeclaredKclCrystallizationContext(request, cancelled.signal), { code: 'CANCELLED' });
  assert.equal(JSON.parse(await agent(JSON.stringify(command), cancelled.signal)).error.code, 'CANCELLED');
  assert.deepEqual(readFileSync(sourcePath), original);
});
