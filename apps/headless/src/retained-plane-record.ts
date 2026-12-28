import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { validateFirstPartyCellReciprocalPlaneInput } from '../../../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-contract.mjs';

export const retainedPlaneRecordKind = 'retained-jarvis-plane-study@1';
export const retainedPlaneRecordMethod = 'first-party-cell-reciprocal-plane@1';
export const retainedPlaneRecordPackHash = '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3';
export const retainedPlaneRecordVersion = 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955';
export const retainedPlaneRecordAttribution = freeze({ license: 'CC BY 4.0', licenseURL: 'https://creativecommons.org/licenses/by/4.0/',
  changes: 'Source cell and sites normalized to the reviewed reciprocal-plane input; plane geometry calculated by the first-party operator.' });
const hash = (value: unknown) => sha256Text(canonical(value));
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(Error('Retained plane study unavailable.'), { code: 'VALIDATION_FAILED' });
}
function exact(value: any, keys: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).sort().join(',') === [...keys].sort().join(','));
}
function bounded(value: unknown) { inspectJson(value, { maxBytes: 131072, maxDepth: 32, maxNodes: 12000 }); }
const digest = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);

/** Inert record validation; this module has no operator/execution dependency. */
export async function verifyRetainedPlaneRecord(raw: unknown) {
  bounded(raw);
  const r = copy(raw) as any;
  exact(r, ['kind','version','projectId','baseRevision','selection','observation','attribution','sha256']);
  check(r.kind === retainedPlaneRecordKind && r.version === 1 && typeof r.projectId === 'string' &&
    /^project:[A-Za-z0-9_.:@/-]{1,160}$/.test(r.projectId) && Number.isSafeInteger(r.baseRevision) &&
    r.baseRevision >= 1 && digest(r.sha256) && canonical(r.attribution) === canonical(retainedPlaneRecordAttribution));
  await inspectRetainedPlaneObservation(r.selection, r.observation);
  const { sha256, ...body } = r;
  check(await hash(body) === sha256);
  return freeze(r);
}

/** Inert observation validation shared by project records and native replay. */
export async function inspectRetainedPlaneObservation(selection: unknown, observation: unknown) {
  bounded({ selection, observation });
  const r = { selection: selection as any, observation: observation as any };
  exact(r.selection, ['structureId','millerIndices']);
  const o = r.observation;
  exact(o, ['scope','operatorExecution','method','measuredPropertyInheritance','result']);
  check(o.scope === 'retained-source-cell-plane-geometry' && o.operatorExecution === 'completed' &&
    o.method === retainedPlaneRecordMethod && o.measuredPropertyInheritance === false);
  const chain = o.result;
  exact(chain, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
  check(chain.schemaVersion === 1 && chain.executionKind === 'native');
  const p = chain.inputs?.projection;
  exact(chain.inputs, ['projection']);
  exact(p, ['structureId','status','source','bindingSHA256','geometry','operatorInput','method','reciprocalConvention','reciprocalUnits']);
  exact(p.source, ['representation','structureId','phaseId','pack','structureSHA256','sources']);
  exact(p.source.pack, ['id','version','manifestSHA256','catalogueHash']);
  check(p.status === 'projected' && p.structureId === r.selection.structureId && p.source.structureId === p.structureId &&
    /^jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-\d+:structure$/.test(p.structureId) &&
    p.source.representation === 'retained-jarvis-periodic-structure@1' && digest(p.source.structureSHA256) &&
    p.source.pack.id === 'crystal:real:curated-v1' && p.source.pack.version === retainedPlaneRecordVersion &&
    p.source.pack.manifestSHA256 === retainedPlaneRecordPackHash && digest(p.source.pack.catalogueHash) &&
    Array.isArray(p.source.sources) && p.source.sources.length === 1 &&
    p.source.sources[0].id === 'jarvis-dft-6815699-v11' &&
    p.source.sources[0].sha256 === 'f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5' &&
    p.source.sources[0].license === retainedPlaneRecordAttribution.license &&
    p.source.sources[0].licenseURL === retainedPlaneRecordAttribution.licenseURL &&
    p.method === retainedPlaneRecordMethod && p.reciprocalConvention === 'A^-T-no-2pi' && p.reciprocalUnits === 'inverse-angstrom');
  const input = validateFirstPartyCellReciprocalPlaneInput(p.operatorInput);
  check(canonical(input) === canonical(p.operatorInput) && canonical(input.millerIndices) === canonical(r.selection.millerIndices));
  const g = p.geometry;
  exact(g, ['kind','frame','lengthUnits','periodicAxes','latticeVectorsAngstrom','fractionalSites','siteMapping']);
  check(g.kind === 'periodic-cell-geometry@1' && g.frame === 'fractional-in-source-lattice' &&
    g.lengthUnits === 'angstrom' && canonical(g.periodicAxes) === '[1,1,1]' &&
    canonical(g.latticeVectorsAngstrom) === canonical(input.latticeVectorsAngstrom) &&
    canonical(g.fractionalSites) === canonical(input.fractionalSites) && Array.isArray(g.siteMapping) &&
    g.siteMapping.length === input.fractionalSites.length);
  for (const [index, site] of g.siteMapping.entries()) {
    exact(site, ['sourceIndex','sourceSiteId','label','element','occupancy','sourceFractional',
      'fractionalCoordinates','cartesianAngstrom']);
    check(site.sourceIndex === index && site.label === input.fractionalSites[index].label &&
      site.occupancy === 1 && canonical(site.fractionalCoordinates) === canonical(input.fractionalSites[index].fractionalCoordinates));
  }
  check(await hash({ source: p.source, operatorInput: p.operatorInput, mapping: g.siteMapping }) === p.bindingSHA256);
  const expected = { schemaVersion: 1, id: 'retainedPlane', nodes: [{ id: 'plane', operator: 'reciprocal-plane@1',
    binding: { input: 'geometry' }, parameters: { millerIndices: input.millerIndices,
      reciprocalConvention: 'A^-T-no-2pi', reciprocalUnits: 'inverse-angstrom' } }],
    outputs: ['plane'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 1000, runTimeoutMs: 5000 } };
  check(canonical(chain.definition) === canonical(expected) && await hash(expected) === chain.definitionSHA256 &&
    await hash(chain.inputs) === chain.inputsSHA256 && Array.isArray(chain.results) && chain.results.length === 1 &&
    Array.isArray(chain.outputs) && chain.outputs.length === 1 && canonical(chain.results[0]) === canonical(chain.outputs[0]));
  const node = chain.results[0];
  exact(node, ['id','status','artifact','receipt']);
  exact(node.artifact, ['sha256','value']);
  exact(node.artifact.value, ['projectionSHA256','plane']);
  exact(node.receipt, ['method','inputSHA256','projectionSHA256','reciprocalConvention','reciprocalUnits','scope']);
  exact(node.artifact.value.plane, ['convention','millerIndices','planeFamilyEquationFractional','cellVolumeAngstrom3',
    'cellConditionInfinity','reciprocalBasisVectorsAngstromInv','reciprocalVectorAngstromInv',
    'reciprocalMagnitudeAngstromInv','dSpacingAngstrom','geometry']);
  const plane = node.artifact.value.plane;
  check(canonical(plane.millerIndices) === canonical(input.millerIndices) &&
    Number.isFinite(plane.dSpacingAngstrom) && plane.dSpacingAngstrom > 0);
  check(node.id === 'plane' && node.status === 'succeeded' && node.artifact.value.projectionSHA256 === p.bindingSHA256 &&
    await hash(node.artifact.value) === node.artifact.sha256 && node.receipt.method === retainedPlaneRecordMethod &&
    node.receipt.inputSHA256 === await hash(p) && node.receipt.projectionSHA256 === p.bindingSHA256 &&
    node.receipt.reciprocalConvention === p.reciprocalConvention && node.receipt.reciprocalUnits === p.reciprocalUnits &&
    node.receipt.scope === 'cell-plane-geometry-only');
  return freeze(copy(observation));
}
