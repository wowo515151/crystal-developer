import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CatalogueRegistry, catalogueSnapshot } from '../../packages/data/src/catalogue.ts';
import { canonicalPackJson } from '../../packages/data/src/pack.ts';
import { searchMaterials, selectPropertyObservations } from '../../packages/data/src/query.ts';
import { validateIdentityRecords, validateStructure, fractionalToCartesian } from '../../packages/core/src/structures.ts';
import { assessPropertyApplicability, validatePropertyRecord, convertQuantity } from '../../packages/core/src/properties.ts';
import { RationalArithmetic } from '../../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../../packages/economics/src/decimal.ts';
import { EconomicsEngine } from '../../packages/economics/src/evaluate.ts';
import { buildProducerIndex } from '../../packages/planner/src/index.ts';
import { defaultPlannerLimits, planRoutes } from '../../packages/planner/src/search.ts';
import { validateProductSpec } from '../../packages/core/src/process.ts';
import { evaluateMaterialFlow } from '../../packages/core/src/material-flow.ts';

const sha = value => createHash('sha256').update(value).digest('hex');
const copy = value => JSON.parse(JSON.stringify(value));
function nearly(a, b) { assert.ok(Math.abs(a - b) <= 1e-10 * Math.max(1, Math.abs(a), Math.abs(b))); }

/** First-party native audit of exact already-published source JSON, never an oracle answer fixture. */
export async function auditRealPack({ validators, Fraction, Decimal }, observe) {
  const publication = JSON.parse(readFileSync('packages/data/published-packs.json', 'utf8'));
  const selected = publication.packs.filter(pack => pack.content === 'real'); assert.equal(selected.length, 1);
  const published = selected[0], directory = path.resolve('apps/web/public/data-packs', published.basePath);
  const manifestBytes = readFileSync(path.join(directory, published.manifestPath)); assert.equal(sha(manifestBytes), published.manifestSHA256);
  const manifest = JSON.parse(manifestBytes); assert.equal(manifest.id, published.id); assert.equal(manifest.version, published.version); assert.equal(manifest.content, 'real');
  const origin = 'https://real-r1-audit.invalid', baseURL = origin + '/crystal-developer/data-packs/' + published.basePath;
  const resources = new Map([[baseURL + published.manifestPath, manifestBytes]]), records = new Map(), shardHashes = {};
  for (const shard of manifest.shards) {
    assert.ok(shard.path.split('/').every(part => /^[A-Za-z0-9_.-]+$/.test(part) && part !== '.' && part !== '..'));
    const bytes = readFileSync(path.join(directory, shard.path)); assert.equal(bytes.length, shard.bytes); assert.equal(sha(bytes), shard.sha256);
    const rows = JSON.parse(bytes); assert.equal(rows.length, shard.records); resources.set(baseURL + shard.path, bytes);
    records.set(shard.kind, [...(records.get(shard.kind) ?? []), ...rows]); shardHashes[shard.path] = shard.sha256;
  }
  const counts = Object.fromEntries([...records].map(([kind, rows]) => [kind, rows.length]));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const contracts = { ...validators, elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum };
  const createRational = () => new RationalArithmetic(Fraction), createMoney = () => new FinancialArithmetic(Decimal);
  const services = { hashText: async text => sha(text), sha256: async bytes => sha(bytes), createArithmetic: createRational, createMoney,
    now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)) };
  const pointer = { id: manifest.id, version: manifest.version, manifestPath: published.manifestPath, manifestSHA256: published.manifestSHA256, baseURL };
  function registry(alter = () => undefined) {
    return new CatalogueRegistry(origin, { 'jarvis-curated@1': pointer }, { ...services, fetch: async (url, maximum) => {
      const replacement = alter(url); if (replacement) return replacement;
      const bytes = resources.get(url); if (!bytes) return { status: 404, url, bytes: new Uint8Array() };
      assert.ok(bytes.length <= maximum); return { status: 200, url, bytes };
    } }, contracts);
  }
  const catalogue = await registry().open('jarvis-curated@1'), snapshot = catalogueSnapshot(catalogue);
  assert.equal(snapshot.coverage.state, 'complete-needed-kinds'); assert.equal(snapshot.coverage.records, total);
  assert.equal(snapshot.coverage.manifestSHA256, published.manifestSHA256);
  assert.equal(snapshot.tables.structures.size, counts.structures); assert.equal(snapshot.tables.properties.size, counts.properties);
  observe('exact-real-publication-all-shard-hashes-and-native-loader', { manifestSHA256: published.manifestSHA256, totalRecords: total, counts, shardHashes });

  const compositions = records.get('compositions') ?? [], phases = records.get('phases') ?? [], structures = records.get('structures') ?? [], specimens = records.get('specimens') ?? [];
  validateIdentityRecords({ compositionIds: compositions.map(record => record.id), phases, structures, specimens }, contracts);
  const byFormula = new Map();
  for (const composition of compositions) { const list = byFormula.get(composition.formulaLabel) ?? []; list.push(composition); byFormula.set(composition.formulaLabel, list); }
  let siteCount = 0;
  for (const structure of structures) {
    const inspected = validateStructure(structure, contracts), [a, b, c] = structure.lattice.vectors;
    // Independent determinant expansion and Cartesian row-vector calculation;
    // no call to the production geometry helper supplies expected values.
    const determinant = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    nearly(inspected.volumeAngstrom3, determinant); assert.ok(determinant > 0);
    for (const site of structure.sites) {
      const expected = [0, 1, 2].map(axis => site.fractional.reduce((sum, value, row) => sum + value * structure.lattice.vectors[row][axis], 0));
      const actual = fractionalToCartesian(structure.lattice, site.fractional); expected.forEach((value, axis) => nearly(value, actual[axis])); siteCount++;
    }
  }
  const groups = [...byFormula].map(([formula, rows]) => ({ formula, compositions: rows.length,
    phaseIds: phases.filter(phase => rows.some(composition => composition.id === phase.compositionId)).map(phase => phase.id) }));
  for (const group of groups) { assert.equal(group.compositions, new Set(group.phaseIds).size); assert.ok(group.phaseIds.every(id => snapshot.tables.phases.has(id))); }
  observe('real-identity-graph-independent-cell-and-cartesian-checks', { compositions: compositions.length, phases: phases.length, structures: structures.length, specimens: specimens.length, distinctFormulaGroups: groups.length, inspectedSites: siteCount, identityGraphSHA256: sha(canonicalPackJson({ compositions, phases, structures, specimens })) });

  const properties = records.get('properties') ?? [], sourceIds = new Set(manifest.sources.map(source => source.id)); let contextRefusals = 0;
  for (const original of properties) {
    const property = validatePropertyRecord(original, contracts); assert.equal(canonicalPackJson(property), canonicalPackJson(original));
    assert.ok(property.provenance.sources.length); for (const source of property.provenance.sources) { assert.ok(sourceIds.has(source.id)); assert.ok(source.url || source.doi); assert.match(source.snapshotHash, /^[a-f0-9]{64}$/); assert.ok(source.license); }
    const request = { subject: property.subject, propertyId: property.propertyId, unit: property.unit, basis: property.basis, conditions: copy(property.conditions) };
    const ownContext = assessPropertyApplicability(property, request, contracts);
    assert.equal(ownContext.status, 'unknown');
    assert.ok(ownContext.reasons.some(reason => reason.field === 'evidence.phaseMatch'));
    const wrongSubject = { ...request, subject: { ...property.subject, id: 'subject:another-source-record' } };
    assert.notEqual(assessPropertyApplicability(property, wrongSubject, contracts).status, 'applicable'); contextRefusals++;
    const wrongMethod = { ...request, conditions: { ...request.conditions, measurementMethod: 'method:incompatible' } };
    assert.notEqual(assessPropertyApplicability(property, wrongMethod, contracts).status, 'applicable'); contextRefusals++;
    const hot = { ...request, conditions: { ...request.conditions, temperature: { value: 500, unit: 'K' } } };
    assert.notEqual(assessPropertyApplicability(property, hot, contracts).status, 'applicable'); contextRefusals++;
    const wrongBasis = { ...request, basis: 'per formula unit' };
    assert.notEqual(assessPropertyApplicability(property, wrongBasis, contracts).status, 'applicable'); contextRefusals++;
    const strict = selectPropertyObservations([property], { id: 'band_gap' }, 'reviewed-source', contracts);
    assert.equal(strict.status, 'unknown'); assert.equal(strict.value.status, 'unknown');
    assert.ok(strict.observationIds.includes(property.id)); assert.ok(strict.reasons.some(reason => reason.includes('EVIDENCE_POLICY_UNSATISFIED')));
  }
  assert.throws(() => convertQuantity({ value: 1, unit: 'eV', basis: 'electron excitation' }, 'CAD'));
  observe('source-properties-exact-values-context-and-no-evidence-promotion', { propertyRecords: properties.length, contextRefusals, propertyDataSHA256: sha(canonicalPackJson(properties)), currencyConversionRefused: true });

  const queryServices = { ...contracts, validateMaterialRow: validators.validateMaterialRow, hashText: services.hashText, now: services.now, yieldControl: services.yieldControl };
  const request = { subjectKinds: ['structure'], evidencePolicy: 'reviewed-source', unknown: 'separate', limit: 100 };
  const all = await searchMaterials(catalogue, request, queryServices);
  assert.equal(all.matches.length, 0); assert.equal(all.unknown.length, structures.length); assert.equal(all.coverage.query.stop, 'complete');
  const limited = await searchMaterials(catalogue, { ...request, limit: 1 }, queryServices);
  assert.equal(limited.coverage.query.truncated, true); assert.equal(limited.coverage.query.stop, 'limit');
  const zt = await searchMaterials(catalogue, { ...request, properties: [{ id: 'zt', at: { temperatureK: 500 }, minimum: 0.5 }] }, queryServices);
  assert.equal(zt.matches.length, 0); assert.equal(zt.unknown.length, structures.length); assert.ok(zt.unknown.every(row => row.properties.zt.status === 'unknown'));
  const unsupported = await searchMaterials(catalogue, { ...request, properties: [{ id: 'photovoltaic_efficiency' }] }, queryServices);
  assert.equal(unsupported.coverage.query.stop, 'unsupported'); assert.equal(unsupported.coverage.query.truncated, true); assert.equal(unsupported.matches.length, 0);
  const propertyShard = manifest.shards.find(shard => shard.kind === 'properties'); assert.ok(propertyShard);
  const absent = await registry(url => url === baseURL + propertyShard.path ? { status: 404, url, bytes: new Uint8Array() } : undefined).open('jarvis-curated@1');
  assert.notEqual(catalogueSnapshot(absent).coverage.state, 'complete-needed-kinds'); assert.equal(catalogueSnapshot(absent).tables.properties.size, 0);
  const changed = Buffer.from(resources.get(baseURL + propertyShard.path)); changed[changed.length - 2] ^= 1;
  const corrupt = await registry(url => url === baseURL + propertyShard.path ? { status: 200, url, bytes: changed } : undefined).open('jarvis-curated@1');
  assert.notEqual(catalogueSnapshot(corrupt).coverage.state, 'complete-needed-kinds'); assert.equal(catalogueSnapshot(corrupt).tables.properties.size, 0);
  observe('native-queries-unknown-limited-unsupported-missing-and-corrupt-shards', { completeUnknown: all.unknown.length, limitedUnknown: limited.unknown.length, ztUnknown: zt.unknown.length, missingPropertiesExcluded: true, corruptPropertiesExcluded: true });

  const sourceRecipes = catalogue.sourceRecipes(); assert.equal(sourceRecipes.length, counts.recipes ?? 0); assert.equal(catalogue.studies().length, 0);
  for (const recipe of sourceRecipes) { assert.equal(recipe.review.planning, 'quarantined'); assert.equal(recipe.review.phaseMatch, 'unresolved'); assert.equal(recipe.links.plannerEligible, false); assert.equal(recipe.links.match, 'composition_only'); }
  const context = { equipment: { status: 'unknown', reasons: ['No qualified equipment context exists in the real snapshot.'] }, reactionRecords: new Map() };
  const empty = { scope: { id: 'real-r1:admitted-producers', version: manifest.version, coverage: 'partial', references: [manifest.id],
    limitations: ['Only admitted executable real producers. Source metadata are quarantined; no global impossibility claim.'], allowedSpeciesIds: [], allowedProducerIds: [], allowedPurchaseIds: [] }, species: [], producers: [], purchases: [] };
  const index = buildProducerIndex(empty, contracts, createRational, context); assert.equal(index.producers.length, 0); assert.equal(index.purchases.length, 0);
  // A desired target is an explicit request, not a claim that any such product
  // or route exists. It is never admitted into the public native catalogue.
  const phase = phases[0], desired = validateProductSpec({ id: 'real-r1:desired-product', target: { compositionId: phase.compositionId, phaseId: phase.id, phaseMatchPolicy: 'exact' },
    form: { status: 'known', value: 'dense-polycrystalline-pellet' }, grade: { status: 'unknown', reasons: ['No measured grade supplied.'] }, dimensions: [], minimumPurity: '1',
    acceptedQuantity: { status: 'known', value: { value: 1, unit: 'kg', basis: 'requested accepted product' } }, propertyConditions: {} });
  const planning = await planRoutes(index, { id: 'real-r1:negative-plan', targets: [{ id: desired.id, spec: desired }], inventory: [], unknownPolicy: 'keep', limits: { ...defaultPlannerLimits, maxStates: 8 } },
    { context, createArithmetic: createRational, digest: services.hashText, now: services.now, yieldControl: services.yieldControl });
  assert.equal(planning.outcomes[0].state, 'missing_data'); assert.equal(planning.outcomes[0].routes.length, 0); assert.equal(planning.outcomes[0].conditionalRoutes.length, 0); assert.equal(planning.outcomes[0].optimality, 'not_proven');
  const flow = { id: 'real-r1:no-route-flow', stocks: [], operations: [], targets: [{ id: desired.id, spec: desired, withdrawals: [] }] };
  const evaluated = evaluateMaterialFlow(flow, contracts, createRational(), context); assert.notEqual(evaluated.checks.inventory.status, 'pass');
  const engine = new EconomicsEngine(Decimal, Fraction, contracts), assumption = { kind: 'user-assumption', reference: 'real-r1:negative-check', rationale: 'Deliberately absent supply/process/price data; no empirical cost claim.' };
  const scenario = engine.scenario({ id: 'real-r1:unknown-costs', version: '1', label: 'base', currency: 'CAD', priceDate: '2026-12-01',
    location: { status: 'unknown', reasons: ['No location quote supplied.'] }, acceptedTargetIds: [desired.id], inventoryValuation: 'replacement', stockPrices: [], categories: [], credits: [], fx: [],
    production: { scaleBasis: 'requested accepted product only', annualOutput: null, annualUnit: 'kg_accepted/year', utilization: null, evidence: assumption } });
  const cost = await engine.evaluate(scenario, flow, context);
  assert.equal(cost.financiallyRankable, false); assert.equal(cost.costPerKgAccepted.status, 'unknown'); assert.notEqual(cost.completeness, 'scenario_total');
  observe('independent-real-quarantine-empty-planner-flow-and-cost-agree', { quarantinedRecipes: sourceRecipes.length, executableStudies: 0, admittedProducers: index.producers.length,
    routes: planning.outcomes[0].routes.length, outcome: planning.outcomes[0].state, inventoryCheck: evaluated.checks.inventory.status,
    financiallyRankable: cost.financiallyRankable, costStatus: cost.costPerKgAccepted.status, completeness: cost.completeness, syntheticPricesUsed: false });
  return { published, manifest, counts, total, properties, structures, phases, services, catalogue, sourceRecipes };
}
