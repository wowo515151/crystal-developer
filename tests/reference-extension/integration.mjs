import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CatalogueRegistry, catalogueSnapshot } from '../../packages/data/src/catalogue.ts';
import { canonicalPackJson } from '../../packages/data/src/pack.ts';
import { searchMaterials } from '../../packages/data/src/query.ts';
import { readReferenceExtensionIndex } from '../../packages/data/src/reference-extension.ts';
import { publishedInventory } from '../../reference-pipeline/build-pack.mjs';

const copy = value => JSON.parse(JSON.stringify(value));
const sha = value => createHash('sha256').update(value).digest('hex');
const encode = value => Buffer.from(canonicalPackJson(value));

/** Rehashed in-memory fixtures exercise scientific binding beyond transport SHA validity. */
export function referenceFixture(built, mutate = () => {}, overrides = {}, old = false) {
  const fixture = {
    manifest: copy(old ? built.oldManifest : built.manifest),
    rows: new Map([...built.oldFiles, ...built.additions].map(item => [item.shard.id, JSON.parse(item.bytes)])),
    missing: new Set(),
  };
  mutate(fixture);
  const baseURL = built.origin + '/crystal-developer/data-packs/packs/real_' + fixture.manifest.version + '/';
  const resources = new Map();
  for (const shard of fixture.manifest.shards) {
    const rows = fixture.rows.get(shard.id); assert.ok(rows);
    const bytes = encode(rows); shard.sha256 = sha(bytes); shard.bytes = bytes.length; shard.records = rows.length;
    if (!fixture.missing.has(shard.id)) resources.set(baseURL + shard.path, bytes);
  }
  const manifestBytes = encode(fixture.manifest);
  resources.set(baseURL + 'manifest.json', manifestBytes);
  const pointer = { id: fixture.manifest.id, version: fixture.manifest.version, baseURL, manifestPath: 'manifest.json', manifestSHA256: sha(manifestBytes) };
  const services = {
    ...built.services, ...overrides,
    fetch: async (url, maximum) => {
      const bytes = resources.get(url);
      if (!bytes) return { status: 404, url, bytes: new Uint8Array() };
      assert.ok(bytes.length <= maximum); return { status: 200, url, bytes };
    },
  };
  const registry = new CatalogueRegistry(built.origin, { 'jarvis-curated@1': pointer }, services, built.contracts);
  return { registry, services, fixture, resources };
}

async function refusesQualifiedExtension(fixture) {
  try {
    const catalogue = await fixture.registry.open('jarvis-curated@1');
    assert.notEqual(catalogueSnapshot(catalogue).coverage.state, 'complete-needed-kinds');
    assert.equal(catalogue.describe().propertyReferences, undefined);
    assert.equal(catalogue.describe().planningReferenceAudits, undefined);
    return;
  } catch (error) {
    assert.equal(error?.code, 'DATA_CORRUPT');
  }
}

export async function runReferenceIntegrationCases(built, validators, observe, checkpoint) {
  let count = 0;
  const test = async (name, action) => {
    checkpoint(name); const variants = await action(); count++;
    observe({ name, state: 'passed', ...(Number.isSafeInteger(variants) ? { variants } : {}) });
  };
  const description = built.catalogue.describe(), property = built.reference.property;
  const propertyShard = built.additions.find(item => item.shard.kind === 'properties').shard.id;
  const phaseShard = built.additions.find(item => item.shard.kind === 'phases').shard.id;
  const indexShard = built.additions.find(item => item.shard.kind === 'index').shard.id;

  await test('old-publication-and-old-catalogue-remain-compatible', async () => {
    assert.deepEqual(publishedInventory(), built.beforeFiles);
    const fixture = referenceFixture(built, () => {}, { referenceAudit: undefined }, true);
    const old = await fixture.registry.open('jarvis-curated@1');
    assert.equal(catalogueSnapshot(old).coverage.state, 'complete-needed-kinds');
    assert.equal(old.referenceStudies().length, 2); assert.equal(old.studies().length, 0);
    assert.equal(old.describe().propertyReferences, undefined); assert.equal(old.describe().planningReferenceAudits, undefined);
    assert.deepEqual(built.proposed.packs.filter(pack => pack.content === 'synthetic'), built.previousIndex.packs.filter(pack => pack.content === 'synthetic'));
  });
  await test('complete-source-graph-and-exact-append-only-index', () => {
    assert.equal(built.snapshot.coverage.state, 'complete-needed-kinds');
    assert.equal(built.additions.length, 4); assert.equal(built.additions.reduce((sum, item) => sum + item.shard.records, 0), 4);
    assert.equal(built.catalogue.referenceStudies().length, 2); assert.equal(built.catalogue.studies().length, 0);
    assert.deepEqual(built.catalogue.get('compositions', built.reference.composition.id), built.reference.composition);
    assert.deepEqual(built.catalogue.get('phases', built.reference.phase.id), built.reference.phase);
    assert.deepEqual(readReferenceExtensionIndex(built.index), built.index);
    assert.ok(!Object.hasOwn(built.index.planningAudit, 'result'));
    assert.equal(built.manifest.sources.filter(source => source.id === built.reference.source.id).length, 1);
    assert.ok(!built.manifest.sources.some(source => source.id.includes('zno-c4')));
  });
  await test('native-get-retains-historical-scalar-maximum-and-source', () => {
    const record = built.catalogue.get('properties', property.id);
    assert.deepEqual(record, property); assert.equal(record.unit, 'degC_IPTS1948');
    assert.deepEqual(record.value, { kind: 'scalar', value: { status: 'known', value: 2051 } });
    assert.equal(record.uncertainty.kind, 'reported');
    assert.deepEqual([record.uncertainty.minus, record.uncertainty.plus, record.uncertainty.unit], [6, 6, 'delta_degC_IPTS1948']);
    assert.equal(record.provenance.sources[0].snapshotHash, built.reference.source.snapshotHash);
    assert.equal(record.provenance.phaseMatch, 'unresolved');
  });
  await test('native-query-separates-modern-unknown-and-raw-historical-observation', async () => {
    const found = await searchMaterials(built.catalogue, {
      phaseIds: [built.reference.phase.id], subjectKinds: ['phase'], properties: [{ id: 'melting_temperature', minimum: 2000 }],
      evidencePolicy: 'reviewed-source', unknown: 'separate', limit: 10,
    }, { ...built.services, validateProvenance: validators.validateProvenance, validateMaterialRow: validators.validateMaterialRow });
    assert.equal(found.coverage.query.stop, 'complete'); assert.equal(found.matches.length, 0); assert.equal(found.unknown.length, 1);
    assert.equal(found.unknown[0].id, built.reference.phase.id);
    assert.deepEqual(found.observations, [property]);
    assert.equal(found.details[0].decisions[0].status, 'unknown');
    assert.deepEqual(found.details[0].decisions[0].observationIds, [property.id]);
    assert.ok(found.details[0].reasons.some(reason => reason.includes('EVIDENCE_POLICY_UNSATISFIED')));
  });
  await test('describe-json-preserves-raw-source-without-invalid-v1-typed-row', () => {
    assert.equal(validators.validateJsonRecord(description), true);
    assert.equal(description.propertyReferences.length, 1);
    const reference = description.propertyReferences[0];
    assert.deepEqual(reference.record, property); assert.deepEqual(reference.reported, built.reference.reported);
    assert.equal(reference.publicWire.typedPropertyRow, 'unsupported-historical-unit-in-frozen-v1');
    assert.equal(reference.publicWire.modernScaleSelection, 'unknown');
    const row = { id: property.id, record: property, inputHash: 'a'.repeat(64), catalogHash: built.snapshot.hash, provenance: property.provenance };
    assert.equal(validators.validatePropertyRow(row), false);
    assert.equal(description.literatureReferences.length, 2);
    assert.ok(Object.isFrozen(description) && Object.isFrozen(reference.record));
  });
  await test('actual-audit-decimal-mass-subtotal-and-native-proof-bindings', async () => {
    const summary = description.planningReferenceAudits[0];
    assert.deepEqual(summary.independent, { nominalProductKg: '0.142264077', rawPurchaseCAD: '0.912840385' });
    assert.equal(summary.extent.value, '1');
    assert.equal(summary.cost.knownSubtotal, '0.912840385');
    assert.deepEqual(summary.cost.purchaseCashOutlay, { status: 'known', value: '0.912840385' });
    assert.deepEqual(summary.cost.consumedMaterialValue, { status: 'known', value: '0.912840385' });
    assert.ok(summary.cost.actualFlowEvaluations >= 2);
    for (const key of ['scenarioHash', 'sourceFlowHash', 'contextHash', 'projectedFlowHash', 'flowResultHash', 'outputHash']) assert.match(summary.cost[key], /^[a-f0-9]{64}$/);
    let actualEconomics = 0;
    const again = referenceFixture(built, () => {}, { referenceAudit: { ...built.services.referenceAudit, createEconomics() { actualEconomics++; return built.createEconomics(); } } });
    const repeated = await again.registry.open('jarvis-curated@1');
    assert.equal(actualEconomics, 1);
    // The native engine issues a fresh cost UUID on each actual evaluation.
    // Compare all scientific/accounting content and every proof hash exactly;
    // only this independently validated, per-evaluation identity may differ.
    const withoutIssuedCostId = rows => rows.map(row => {
      assert.match(row.cost.id, /^cost:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
      const { id: _issuedId, ...cost } = row.cost;
      return { ...row, cost };
    });
    assert.deepEqual(withoutIssuedCostId(repeated.describe().planningReferenceAudits), withoutIssuedCostId(description.planningReferenceAudits));
  });
  await test('source-quantities-and-assumptions-never-become-accepted-or-rankable', () => {
    const summary = description.planningReferenceAudits[0];
    assert.equal(summary.sourceReferenceId, 'literature:ma14247674:reference:hp1');
    assert.equal(summary.sourceReported.sample.reportedSpecimenMass.value, '19.35');
    assert.equal(summary.sourceReported.sample.hotPressDwellSeconds, 300);
    assert.equal(summary.assumptions.selectedBy, 'agent-selected-illustrative-audit-profile-not-human-supplied-values');
    assert.equal(summary.cost.categories.length, 14); assert.ok(summary.cost.categories.every(category => category.cost === null));
    for (const key of ['acceptedMassKg', 'batchCost', 'costPerKgAccepted']) assert.equal(summary.cost[key].status, 'unknown');
    assert.equal(summary.cost.financiallyRankable, false); assert.notEqual(summary.cost.completeness, 'scenario_total');
    assert.ok(summary.withdrawals.every(target => target.withdrawals.length === 0));
    assert.ok(summary.targets.every(target => target.acceptedMass === null));
    for (const key of ['capacity', 'productQuality', 'acceptedQuantity', 'phase', 'form']) assert.equal(summary.processAssessment.checks[key].status, 'unknown');
    assert.equal(summary.flowChecks.financialCompleteness.status, 'unknown');
    assert.equal(built.catalogue.get('phases', built.reference.phase.id).structureIds.length, 0);
    assert.notEqual(built.reference.composition.id, built.catalogue.referenceStudies()[0].record.compositionId);
  });
  await test('rehashed-nbs-value-unit-pressure-source-and-phase-tampering-refused', async () => {
    const changes = [
      row => { row.value.value.value = 2052; },
      row => { row.unit = 'degC'; row.uncertainty.unit = 'delta_degC'; },
      row => { row.conditions.pressure.value = 101325; },
      row => { row.provenance.sources[0].doi = '10.1234/other'; },
      row => { row.subject.id = 'literature:ma14247674:phase:hp1-spinel'; },
    ];
    for (const change of changes) {
      await refusesQualifiedExtension(referenceFixture(built, fixture => change(fixture.rows.get(propertyShard)[0])));
    }
    return changes.length;
  });
  await test('rehashed-assumption-pin-saved-result-source-dependency-and-hp-facts-refused', async () => {
    const changes = [
      fixture => { fixture.rows.get(indexShard)[0].planningAudit.assumptions.prices.items[0].value = '0'; },
      fixture => { fixture.rows.get(indexShard)[0].propertyReference.factsSHA256 = 'f'.repeat(64); },
      fixture => { fixture.rows.get(indexShard)[0].planningAudit.result = { financiallyRankable: true }; },
      fixture => { fixture.manifest.shards.find(shard => shard.id === indexShard).sourceIds = [built.reference.source.id]; },
      fixture => {
        const shard = fixture.manifest.shards.find(shard => shard.kind === 'recipes' && shard.id.startsWith('literature:'));
        fixture.rows.get(shard.id)[0].reported.sample.reportedSpecimenMass.value = '1935';
      },
    ];
    for (const change of changes) await refusesQualifiedExtension(referenceFixture(built, change));
    return changes.length;
  });
  await test('orphan-identity-missing-index-and-partial-transport-never-issue-summary', async () => {
    await refusesQualifiedExtension(referenceFixture(built, fixture => { fixture.rows.get(phaseShard)[0].compositionId = 'missing:composition'; }));
    await refusesQualifiedExtension(referenceFixture(built, fixture => { fixture.manifest.shards = fixture.manifest.shards.filter(shard => shard.id !== indexShard); }));
    const fixture = referenceFixture(built, fixture => fixture.missing.add(indexShard));
    const partial = await fixture.registry.open('jarvis-curated@1');
    assert.equal(catalogueSnapshot(partial).coverage.state, 'partial');
    assert.ok(catalogueSnapshot(partial).coverage.missingShards.some(shard => shard.id === indexShard));
    assert.equal(partial.describe().propertyReferences, undefined); assert.equal(partial.describe().planningReferenceAudits, undefined);
    return 3;
  });
  await test('required-native-adapter-unavailable-is-explicit', async () => {
    const fixture = referenceFixture(built, () => {}, { referenceAudit: undefined });
    await assert.rejects(fixture.registry.open('jarvis-curated@1'), error => error?.code === 'UNSUPPORTED_CAPABILITY');
  });
  await test('cancelled-and-expired-audit-never-exposes-stale-qualified-summary', async () => {
    const assumptions = canonicalPackJson(built.index.planningAudit.assumptions);
    for (const kind of ['cancelled', 'limited']) {
      const abort = new AbortController(); let clock = 0;
      const fixture = referenceFixture(built, () => {}, {
        now: () => clock,
        hashText: async text => {
          if (text === assumptions) { if (kind === 'cancelled') abort.abort(); else clock = 10000; }
          return sha(text);
        },
      });
      const stopped = await fixture.registry.open('jarvis-curated@1', { signal: abort.signal });
      assert.equal(catalogueSnapshot(stopped).coverage.state, kind);
      assert.equal(stopped.describe().propertyReferences, undefined); assert.equal(stopped.describe().planningReferenceAudits, undefined);
      assert.equal(catalogueSnapshot(stopped).referenceExtension, undefined);
    }
    return 2;
  });
  assert.equal(count, 12);
  return { caseCount: count, rehashedScientificNegatives: 10, completeReferences: description.propertyReferences.length, completeAudits: description.planningReferenceAudits.length };
}
