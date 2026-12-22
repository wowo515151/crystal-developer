import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CatalogueRegistry } from '../../packages/data/src/catalogue.ts';
import { canonicalPackJson } from '../../packages/data/src/pack.ts';
import { buildSyntheticStudy } from '../../data-pipeline/synthetic-study.mjs';
import { validateIdentityRecords, validateSpecimen } from '../../packages/core/src/structures.ts';
import { validatePropertyRecord } from '../../packages/core/src/properties.ts';
import { RationalArithmetic } from '../../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../../packages/economics/src/decimal.ts';
import { EconomicsEngine } from '../../packages/economics/src/evaluate.ts';

export const sha = value => createHash('sha256').update(value).digest('hex');
export const copy = value => JSON.parse(JSON.stringify(value));

/** Actual first-party source-pack JSON, actual native cores and loader; no broker oracle answers. */
export async function sourceFixture({ validators, Fraction, Decimal, checkpoint }, alter = () => {},
  label = 'Actual first-party fictional pellet reference source JSON') {
  assert.ok(['Actual first-party fictional pellet reference source JSON',
    'Actual first-party fictional ceramic-body property and cost source JSON',
    'Actual first-party fictional thin-film property and cost source JSON',
    'Actual first-party fictional ceramic-body accepted-piece batch source JSON',
    'Actual first-party fictional ceramic thermoelectric-leg lineage source JSON'].includes(label));
  const contracts = validators;
  const createRational = () => new RationalArithmetic(Fraction);
  const createMoney = () => new FinancialArithmetic(Decimal);
  checkpoint?.('BUILD');
  let dataset;
  try { dataset = await buildSyntheticStudy({
    validators: contracts, arithmetic: createRational, digest: sha,
    validateIdentityRecords, validatePropertyRecord, validateSpecimen,
  }); } catch (error) {
    if (['species', 'process', 'scenario', 'transport', 'index', 'search', 'flow', 'cost'].includes(error?.checkpoint))
      checkpoint?.('BUILD_' + error.checkpoint.toUpperCase());
    throw error;
  }
  // Derived records are frozen by the scientific service. Scenario edits apply
  // only to a detached JSON pack snapshot, never to issued native records.
  const detached = copy(dataset);
  assert.equal(JSON.stringify(detached), JSON.stringify(dataset), 'Synthetic snapshot serialization must be unchanged');
  dataset = detached;
  checkpoint?.('ALTER');
  alter(dataset);
  checkpoint?.('PACK');
  const sourceMap = new Map();
  const visit = value => {
    if (!value || typeof value !== 'object') return;
    if (value.provenance?.sources) {
      for (const source of value.provenance.sources) {
        const prior = sourceMap.get(source.id);
        if (prior) assert.deepEqual(prior, source);
        sourceMap.set(source.id, source);
      }
    }
    for (const item of Object.values(value)) visit(item);
  };
  visit(dataset);
  const sources = [...sourceMap.values()].map(source => ({
    id: source.id, version: source.snapshotVersion, sha256: source.snapshotHash,
    url: source.url, license: source.license,
    licenseURL: source.license === 'CC0-1.0'
      ? 'https://creativecommons.org/publicdomain/zero/1.0/'
      : 'https://opensource.org/license/mit',
    attribution: 'Explicit first-party synthetic source fixture; no measured material or prices',
  }));
  const content = Object.entries(dataset).map(([kind, records]) => {
    const bytes = new TextEncoder().encode(canonicalPackJson(records));
    return { kind, records, bytes, sha256: sha(bytes) };
  });
  const version = 'v1-' + sha(content.map(item => item.kind + ':' + item.sha256).join('\n'));
  const origin = 'https://r1-native.invalid';
  const baseURL = origin + '/crystal-developer/data-packs/packs/synthetic_' + version + '/';
  const resources = new Map();
  const shards = content.map(item => {
    const path = item.kind + '.json';
    resources.set(baseURL + path, item.bytes);
    return {
      id: 'shard:' + item.kind, path, sha256: item.sha256, bytes: item.bytes.length,
      compressedBytes: null, records: item.records.length, kind: item.kind,
      elements: ['Al', 'O'], propertyIds: item.kind === 'properties' ? [...new Set(item.records.map(record => record.propertyId))] : [],
      sourceIds: sources.map(source => source.id),
    };
  });
  const manifest = {
    schema: 1, id: 'crystal:synthetic:curated-v1', version,
    label,
    content: 'synthetic', recordSchema: 'crystal-native-pack-v1', sources,
    chemicalSystems: ['Al-O'], coverage: ['explicit fictional specimens and bounded source recipes'],
    limitations: ['Synthetic hand values; no empirical performance, real prices or manufacturing advice'],
    planningDomains: ['synthetic-finite-planning'], shards,
  };
  const manifestBytes = new TextEncoder().encode(canonicalPackJson(manifest));
  resources.set(baseURL + 'manifest.json', manifestBytes);
  const pointer = {
    id: manifest.id, version, baseURL, manifestPath: 'manifest.json',
    manifestSHA256: sha(manifestBytes),
  };
  const calls = [];
  const now = () => performance.now();
  const yieldControl = () => new Promise(resolve => setTimeout(resolve, 0));
  const hashText = async text => sha(text);
  const catalogues = new CatalogueRegistry(origin, { 'tutorial-solid-state@1': pointer }, {
    now, yieldControl, hashText, createArithmetic: createRational, createMoney,
    sha256: async bytes => sha(bytes),
    fetch: async (url, maximum) => {
      calls.push(url);
      const bytes = resources.get(url);
      if (!bytes) return { status: 404, url, bytes: new Uint8Array() };
      assert.ok(bytes.length <= maximum);
      return { status: 200, url, bytes };
    },
  }, contracts);
  checkpoint?.('LOAD');
  const catalogue = await catalogues.open('tutorial-solid-state@1');
  const coverage = catalogue.describe().coverage;
  if (coverage.state === 'complete-needed-kinds') checkpoint?.('STUDIES');
  else {
    const missing = coverage.missingShards[0];
    const kind = ['shard:compositions', 'shard:phases', 'shard:specimens', 'shard:properties', 'shard:recipes', 'shard:index'].includes(missing?.id) ? missing.id.slice(6).toUpperCase() : 'OTHER';
    const reason = ['DATA_CORRUPT', 'RESOURCE_LIMIT', 'CANCELLED', 'UNSUPPORTED_CAPABILITY', 'COVERAGE_UNAVAILABLE'].includes(missing?.reason) ? missing.reason : 'OTHER';
    checkpoint?.('LOAD_' + kind + '_' + reason);
  }
  const studies = catalogue.studies();
  assert.equal(studies.length, 2);
  const inputs = { costScenarios: { baseline: copy(studies[0].costScenario) } };
  const input = {
    revision: 1, schemaId: 'inputs:r1-cost-scenarios', schemaVersion: '1.0.0',
    schemaHash: sha('first-party-r1-native-test-input-schema'), inputs,
    hash: sha(JSON.stringify(inputs)),
  };
  const services = {
    catalogues, contracts, Decimal, createRational, createMoney, now, yieldControl, hashText,
    createEconomics: () => new EconomicsEngine(Decimal, Fraction, contracts),
  };
  return { services, input, dataset, resources, pointer, manifest, calls };
}
