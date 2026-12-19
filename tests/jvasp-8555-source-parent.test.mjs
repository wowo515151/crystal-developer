import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProposalAuthority, proposalCanonical } from '../packages/candidates/src/proposals.ts';
import { ownedCatalogueContracts } from '../packages/projects/src/owned-project-contracts.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = async text => digest(Buffer.from(text, 'utf8'));
const canonicalHash = value => hash(proposalCanonical(value));
const read = path => readFile(resolve(root, path));
const pin = { prototypeSHA256: 'd63649967b2012e9da9b683ddbb6e5b0444ca960ca01587eebc0fe9b5cb8385a',
  policySHA256: '4100ac294f51dbb6f30f8fff7092a3a6f364b1a1bcb7934333c58f0cfbae7305', scope: 'reviewed-source-prototype' };

test('reviewed JVASP-8555 source geometry and bounded hypothetical substitution', async () => {
  const profile = JSON.parse(await read('packages/candidates/reference/jvasp-8555.json'));
  assert.deepEqual(profile.pin, pin);
  assert.equal(await canonicalHash(profile.prototype), pin.prototypeSHA256);
  assert.equal(await canonicalHash(profile.policy), pin.policySHA256);
  assert.equal(profile.policy.prototypeSHA256, pin.prototypeSHA256);
  const pack = profile.sourcePack, packRoot = 'apps/web/public/data-packs/packs/real_' + pack.version + '/';
  const manifestBytes = await read(packRoot + 'manifest.json');
  assert.equal(digest(manifestBytes), '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3');
  assert.equal(digest(manifestBytes), pack.manifestSHA256);
  const manifest = JSON.parse(manifestBytes);
  assert.equal(manifest.id, pack.id); assert.equal(manifest.version, pack.version);
  for (const [kind, field] of [['compositions', 'composition'], ['phases', 'phase'], ['structures', 'structure']]) {
    const shard = manifest.shards.find(item => item.path === pack.shardPins[kind].path);
    assert.ok(shard && shard.kind === kind);
    const bytes = await read(packRoot + shard.path);
    assert.equal(bytes.length, shard.bytes); assert.equal(digest(bytes), shard.sha256);
    assert.equal(shard.sha256, pack.shardPins[kind].sha256);
    const rows = JSON.parse(bytes).filter(row => row.id === profile.prototype[field].id);
    assert.equal(rows.length, 1); assert.deepEqual(profile.prototype[field], rows[0]);
  }
  const { prototype, policy } = profile, { structure, phase, composition } = prototype;
  assert.equal(composition.formulaLabel, 'NaCl');
  assert.equal(phase.compositionId, composition.id); assert.deepEqual(phase.structureIds, [structure.id]);
  assert.equal(structure.phaseId, phase.id); assert.equal(structure.provenance.phaseMatch, 'unresolved');
  assert.equal(await canonicalHash(structure), profile.structureSHA256);
  assert.equal(await canonicalHash(structure.sites.map(site => site.fractional)), profile.coordinateSHA256);
  assert.equal(profile.attribution.source.license, 'CC BY 4.0');
  assert.equal(profile.attribution.licenseURL, 'https://creativecommons.org/licenses/by/4.0/');
  assert.equal(profile.attribution.source.snapshotHash, pack.snapshotSHA256);
  const historicalBytes = await read('docs/verification/aflow-real-reference-2330849.json');
  assert.equal(digest(historicalBytes), profile.historicalComparison.receiptSHA256);
  const historical = JSON.parse(historicalBytes).recordOutcomes.find(row => row.recordId === 'JVASP-8555');
  assert.equal(historical.formula, 'NaCl'); assert.equal(historical.candidateLabel, 'AB_cP2_221_a_b-002');
  assert.equal(historical.candidateHit, true);

  const authority = new ProposalAuthority([pin], { contracts: ownedCatalogueContracts, Fraction: undefined, hash, yieldControl: async () => {} });
  const changed = structuredClone(prototype); changed.structure.sites[1].fractional[0] = 0.5;
  await assert.rejects(() => authority.admit(changed, policy), { code: 'PROTOTYPE_NOT_ADMITTED' });
  const changedPolicy = structuredClone(policy); changedPolicy.groups[0].allowedElements.push('Li');
  await assert.rejects(() => authority.admit(prototype, changedPolicy), { code: 'PROTOTYPE_NOT_ADMITTED' });
  const token = await authority.admit(prototype, policy);
  const request = { runId: 'run:JVASP-8555-reference', seed: 'seed:JVASP-8555', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  await assert.rejects(() => authority.generate(structuredClone(token), request), { code: 'PROTOTYPE_NOT_ADMITTED' });
  const batch = await authority.generate(token, request);
  assert.equal(batch.accounting.stop, 'complete'); assert.equal(batch.accounting.unchangedSource, 1);
  assert.equal(batch.accounting.retained, 1); assert.equal(batch.accounting.unvisitedTuples, 0);
  assert.equal(batch.accounting.siteVisits, 4);
  const candidate = batch.candidates[0];
  assert.deepEqual(candidate.structure.lattice, structure.lattice);
  assert.deepEqual(candidate.structure.sites.map(site => site.fractional), structure.sites.map(site => site.fractional));
  assert.deepEqual(candidate.structure.sites.map(site => site.species[0].element), ['K', 'Cl']);
  assert.equal(candidate.geometryStatus, 'hypothetical_unrelaxed'); assert.deepEqual(candidate.inheritedProperties, []);
  assert.equal(candidate.composition.provenance.phaseMatch, 'unresolved');
  assert.deepEqual(candidate.composition.provenance.sources, structure.provenance.sources);
  assert.equal(candidate.generation.parent.prototypeSHA256, pin.prototypeSHA256);
  assert.equal(candidate.generation.parent.policySHA256, pin.policySHA256);
  assert.equal(candidate.generation.transforms[0].sites[0].parentSiteId, structure.sites[0].id);
  const limited = await authority.generate(token, { ...request, budget: { ...request.budget, maxTuples: 1 } });
  assert.equal(limited.accounting.stop, 'tuple-budget'); assert.equal(limited.accounting.unvisitedTuples, 1);
});
