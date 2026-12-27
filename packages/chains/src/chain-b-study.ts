import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, type ProjectDocument } from '../../projects/src/store.ts';
import { createCapturedOpenChemLibService } from './chain-b-captured-source.ts';
import { validatePubChemCapture, projectPubChemCapture, type PubChemCapture } from './chain-a-study.ts';
import { validateRDKitDescriptorInput } from '../../../dataviewer/solvers/adapters/rdkit-descriptors-contract.mjs';
import { isPreparedSourceIndexReceipt } from './ocl-neighbour-preparation.ts';
import { freezeChain } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';

const method = 'openchemlib-9.26.0-source-mapped-ensemble-mmff94@1';
const frame = 'source-xyz-to-ocl-x-neg-y-neg-z@1';
const projectId = 'chain-b-captured-study';
/** Identity of the fixed host-provisioned runtime, not a caller assertion. */
export const capturedChainBRuntimeIdentity = Object.freeze({ schemaVersion: 1, engine: 'OpenChemLib JS', version: '9.26.0',
  moduleSHA256: '2d7fb693bc4ee83dbc8d3a2fd3cd7edcc0195ac2af3b5daac948b4f99cede4b3',
  resourcesSHA256: 'd2741130d5a5546aeebebc43eb3dac937881b04755fefe5925e4b228a56bee14' });

/** A source-only graph transformation. It never issues a calculation handle. */
export async function inspectCapturedChainBMappedSmiles(OCL: unknown, identity: unknown, raw: unknown, signal?: AbortSignal) {
  check(canonical(identity) === canonical(capturedChainBRuntimeIdentity));
  const request = snapshotCapturedChainBRequest(raw);
  active(signal);
  const service = createCapturedOpenChemLibService(OCL);
  const prepared = await service.prepare(request.capture);
  active(signal);
  const receipt = await service.inspectMappedSmiles(prepared, signal);
  active(signal);
  return receipt;
}
const hash = (v: unknown) => sha256Text(canonical(v));
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const services = { hash: sha256Text, timestamp: () => new Date().toISOString() };
function check(ok: unknown): asserts ok {
  if (!ok) throw Object.assign(Error('Invalid captured Chain B evidence.'), { code: 'VALIDATION_FAILED' });
}
function exact(v: any, keys: string[]) {
  check(v && typeof v === 'object' && !Array.isArray(v) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k)));
}
function active(signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(Error('Cancelled.'), { code: 'CANCELLED' });
}
export interface CapturedChainBRequest {
  version: 1;
  capture: PubChemCapture;
  options: { forceFieldTable: string; maxIterations: number; conformerCount: number };
}
type PreflightStage = 'request' | 'capture' | 'projection' | 'descriptor' | 'graph';
type PreflightReason = 'CANCELLED' | 'RESOURCE_LIMIT' | 'INVALID_WIRE_DATA' | 'REQUIRES_3D' |
  'REQUIRES_EMBEDDED_CID' | 'V2000_3D_REQUIRED' | 'INVALID_ATOM_COUNT' | 'ATOM_COUNT_OUTSIDE_SCOPE' |
  'CID_MISMATCH' | 'MALFORMED_ATOM_ROW' | 'COORDINATE_OUTSIDE_SCOPE' | 'PROJECTION_REJECTED' |
  'DUPLICATE_COORDINATES' | 'VALIDATION_REJECTED' | 'UNSUPPORTED_DESCRIPTOR_FEATURE' |
  'DESCRIPTOR_FORMAT_REJECTED' | 'IMPLEMENTATION_FAILURE';
type PreflightDiagnostic = { stage: PreflightStage; reason: PreflightReason; status: 'rejected' | 'failed' | 'cancelled' };
// Only these trusted validator messages select a public code. Messages and input
// text themselves never leave this boundary.
function preflightDiagnostic(stage: PreflightStage, error: unknown): PreflightDiagnostic {
  const e = error as { code?: string; message?: string } | null;
  if (e?.code === 'CANCELLED') return { stage, status: 'cancelled', reason: 'CANCELLED' };
  if (e?.code === 'RESOURCE_LIMIT') return { stage, status: 'rejected', reason: 'RESOURCE_LIMIT' };
  if (e?.code === 'SERIALIZATION_INVALID') return { stage, status: 'rejected', reason: 'INVALID_WIRE_DATA' };
  if (e?.code === 'VALIDATION_FAILED') {
    const projectionReasons: Record<string, PreflightReason> = {
      'Provider-declared 3D required': 'REQUIRES_3D',
      'Embedded CID required': 'REQUIRES_EMBEDDED_CID',
      'One V2000 3D SDF required': 'V2000_3D_REQUIRED',
      'Invalid atom count': 'INVALID_ATOM_COUNT',
      'Atom count outside 2–32': 'ATOM_COUNT_OUTSIDE_SCOPE',
      'Embedded CID mismatch': 'CID_MISMATCH',
      'Malformed V2000 atom row': 'MALFORMED_ATOM_ROW',
      'Coordinate outside histogram domain': 'COORDINATE_OUTSIDE_SCOPE',
    };
    return { stage, status: 'rejected', reason: stage === 'projection'
      ? projectionReasons[e.message ?? ''] ?? 'PROJECTION_REJECTED'
      : stage === 'graph' ? 'DUPLICATE_COORDINATES' : 'VALIDATION_REJECTED' };
  }
  if (stage === 'descriptor' && typeof e?.message === 'string') {
    const m = e.message;
    const reason = /^(MOL block|V2000 (?:reserved|atom|bond|MOL)|Atom \d+ [XYZ])/.test(m)
      ? (/unsupported/.test(m) ? 'UNSUPPORTED_DESCRIPTOR_FEATURE' : 'DESCRIPTOR_FORMAT_REJECTED') : null;
    if (reason && (error instanceof TypeError || error instanceof RangeError))
      return { stage, status: 'rejected', reason };
  }
  return { stage, status: 'failed', reason: 'IMPLEMENTATION_FAILURE' };
}
async function capturedPreflight(raw: unknown, signal?: AbortSignal, report?: (d: PreflightDiagnostic) => void) {
  let stage: PreflightStage = 'request';
  try {
    const request = snapshotCapturedChainBRequest(raw);
    active(signal);
    stage = 'capture';
    await validatePubChemCapture(request.capture);
    stage = 'projection';
    await projectPubChemCapture(request.capture);
    stage = 'descriptor';
    const end = [...request.capture.sdf.matchAll(/^M  END(?:\r?\n|$)/gm)];
    check(end.length === 1);
    const molBlock = request.capture.sdf.slice(0, end[0].index! + end[0][0].length);
    const graph = validateRDKitDescriptorInput({ molBlock });
    stage = 'graph';
    check(new Set(graph.atoms.map((a: any) => JSON.stringify(a.coordinates))).size === graph.atomCount);
    active(signal);
    return freezeChain({ kind: 'chain-b-source-preflight@1' as const, sourceCaptureTrust: 'caller-supplied-unverified' as const,
      captureSHA256: request.capture.sha256, molBlockSHA256: await sha256Text(molBlock),
      graphSHA256: await hash({ atoms: graph.atoms, bonds: graph.bonds }), atomCount: graph.atomCount,
      bondCount: graph.bondCount, options: request.options, scientificQualification: false as const });
  } catch (error) {
    report?.(preflightDiagnostic(stage, error));
    throw error; // Preserve the established preflight error contract.
  }
}
/** Source-only preflight. It issues no native handle and does not start OCL. */
export function preflightCapturedChainB(raw: unknown, signal?: AbortSignal) {
  return capturedPreflight(raw, signal);
}
/** Bounded diagnostic view of the same checks. Never returns validator messages. */
export async function diagnoseCapturedChainBPreflight(raw: unknown, signal?: AbortSignal) {
  let diagnostic: PreflightDiagnostic | undefined;
  try {
    return { status: 'ready' as const, receipt: await capturedPreflight(raw, signal, d => { diagnostic = d; }) };
  } catch {
    return diagnostic ?? { stage: 'request' as const, status: 'failed' as const, reason: 'IMPLEMENTATION_FAILURE' };
  }
}
export function snapshotCapturedChainBRequest(raw: unknown): CapturedChainBRequest {
  inspectJson(raw, { maxBytes: 73728, maxDepth: 12, maxNodes: 512 });
  const r = copy(raw) as CapturedChainBRequest;
  exact(r, ['version','capture','options']);
  exact(r.options, ['forceFieldTable','maxIterations','conformerCount']);
  check(r.version === 1 && ['MMFF94','MMFF94s','MMFF94s+'].includes(r.options.forceFieldTable) &&
    Number.isSafeInteger(r.options.maxIterations) && r.options.maxIterations >= 50 && r.options.maxIterations <= 1000 &&
    Number.isSafeInteger(r.options.conformerCount) && r.options.conformerCount >= 2 && r.options.conformerCount <= 4);
  return r;
}

/** Fixed host capability. The OCL object and prepared handles never cross the data boundary. */
export function createCapturedChainBStudyHost(OCL: unknown, verifiedIdentity: unknown) {
  check(canonical(verifiedIdentity) === canonical(capturedChainBRuntimeIdentity));
  const native = createCapturedOpenChemLibService(OCL);
  return async (raw: CapturedChainBRequest, signal?: AbortSignal) => {
    const request = snapshotCapturedChainBRequest(raw);
    active(signal);
    const prepared = await native.prepare(request.capture);
    active(signal);
    const result = await native.run(prepared, request.options, signal);
    active(signal);
    const evidence = { kind: 'chain-b-captured-native@1', runtimeIdentity: capturedChainBRuntimeIdentity, preparation: prepared.receipt, result };
    const source = canonical(request.capture);
    const inputs = { definition: result.definition, inputsSHA256: result.inputsSHA256 };
    const doc: ProjectDocument = { source: { documentId: 'chain-b-source', revision: 1, source, hash: await sha256Text(source) },
      input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1.0.0',
        schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: copy(inputs) as any, hash: await sha256Text(JSON.stringify(inputs)) },
      packs: [], priceOverrides: {}, authoredRecords: [{ ...copy(evidence), sha256: await hash(evidence) }] as any, preferences: {} };
    const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
    await store.create(projectId, 'Captured Chain B ensemble', doc);
    const project = await store.export(projectId);
    active(signal);
    const inspected = await inspectCapturedChainBProject(project, signal);
    active(signal);
    return freezeChain({ ...inspected, trust: 'native-produced' as const, project });
  };
}

/** Validate a portable project's bindings. This function never invokes OCL or issues handles. */
export async function inspectCapturedChainBProject(project: string, signal?: AbortSignal) {
  check(typeof project === 'string' && project.length <= 8388608 && new TextEncoder().encode(project).length <= 8388608);
  active(signal);
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  let evidence: any;
  const opened = await store.import(project, projectId, async envelope => {
    check(envelope.id === projectId);
    const doc = envelope.revisions.at(-1)!.document;
    check(doc.authoredRecords.length === 1);
    const record: any = doc.authoredRecords[0];
    exact(record, ['kind','runtimeIdentity','preparation','result','sha256']);
    const { sha256, ...body } = record;
    check(body.kind === 'chain-b-captured-native@1' && sha256 === await hash(body) &&
      canonical(body.runtimeIdentity) === canonical(capturedChainBRuntimeIdentity));
    const r = body.result, prep = body.preparation;
    exact(r, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
    exact(r.inputs, ['source']);
    const s = r.inputs.source, capture = s.capture as PubChemCapture;
    exact(s, ['capture','captureSHA256','molBlockSHA256','graphSHA256','method','frame']);
    await validatePubChemCapture(capture);
    await projectPubChemCapture(capture);
    const end = [...capture.sdf.matchAll(/^M  END(?:\r?\n|$)/gm)];
    check(end.length === 1);
    const mol = capture.sdf.slice(0, end[0].index! + end[0][0].length);
    const graph = validateRDKitDescriptorInput({ molBlock: mol });
    const n = graph.atomCount;
    exact(prep, ['method','frame','sourceTrust','captureSHA256','molBlockSHA256','graphSHA256','preparation',
      'sourceAtomCount','sourceBondCount','bookkeeping']);
    check(prep.method === method && prep.frame === frame && prep.sourceTrust === 'caller-supplied-unverified' &&
      prep.captureSHA256 === capture.sha256 && prep.molBlockSHA256 === await sha256Text(mol) &&
      prep.graphSHA256 === await hash({ atoms: graph.atoms, bonds: graph.bonds }) &&
      prep.sourceAtomCount === n && prep.sourceBondCount === graph.bondCount &&
      isPreparedSourceIndexReceipt(prep.preparation, n) &&
      prep.bookkeeping === 'Temporary source-index atom maps; source atom maps unsupported by reduced profile.' &&
      s.captureSHA256 === prep.captureSHA256 && s.molBlockSHA256 === prep.molBlockSHA256 &&
      s.graphSHA256 === prep.graphSHA256 && s.method === method && s.frame === frame);
    const options = snapshotCapturedChainBRequest({version: 1, capture, options: r.definition?.nodes?.[0]?.parameters}).options;
    const definition = {schemaVersion: 1, id: 'capturedOclEnsemble',
      nodes: [{id: 'ensemble', operator: method, parameters: options, binding: {input: 'source'}}],
      outputs: ['ensemble'], limits: {maxNodes: 1, concurrency: 1, timeoutMs: 45000, runTimeoutMs: 45000}};
    check(r.schemaVersion === 1 && r.executionKind === 'native' && canonical(r.definition) === canonical(definition) &&
      r.definitionSHA256 === await hash(definition) && r.inputsSHA256 === await hash(r.inputs) &&
      doc.source.source === canonical(capture) && doc.input.schemaId === 'urn:crystal:v1:JsonRecord' &&
      doc.input.schemaVersion === '1.0.0' && doc.input.schemaHash === ownedProjectSchemaPins.JsonRecord &&
      canonical(doc.input.inputs) === canonical({definition, inputsSHA256: r.inputsSHA256}) &&
      Array.isArray(r.results) && r.results.length === 1 && canonical(r.outputs) === canonical(r.results));
    const node = r.results[0];
    exact(node, ['id','status','artifact','receipt']);
    check(node.id === 'ensemble' && node.status === 'succeeded');
    exact(node.artifact, ['sha256','value']);
    const v = node.artifact.value;
    exact(v, ['captureSHA256','molBlockSHA256','graphSHA256','method','frame','engine','parameters','attempts',
      'coordinateFrame','outcome','selectedSeed','energyUnits','coordinateUnits','unitBasis','freshFieldEnergyTolerance','scope']);
    check(v.captureSHA256 === s.captureSHA256 && v.molBlockSHA256 === s.molBlockSHA256 && v.graphSHA256 === s.graphSHA256 &&
      v.method === method && v.frame === frame && v.engine === 'OpenChemLib JS 9.26.0' &&
      v.coordinateFrame === 'OpenChemLib native frame; source-index order' && v.energyUnits === 'kcal/mol' &&
      v.coordinateUnits === 'angstrom' && v.unitBasis === 'Inherited existing OpenChemLib adapter convention; no physical calibration' &&
      v.scope === 'sample-relative generated candidates; coordinates are unrounded native readbacks' &&
      canonical(v.parameters) === canonical(options) && v.freshFieldEnergyTolerance === 1e-8 &&
      Array.isArray(v.attempts) && v.attempts.length === options.conformerCount &&
      node.artifact.sha256 === await hash(v) &&
      canonical(node.receipt) === canonical({method, captureSHA256: s.captureSHA256, molBlockSHA256: s.molBlockSHA256,
        outputSHA256: node.artifact.sha256, coordinatePrecision: 'native-number-readback'}));
    const good = [];
    const map = (a: any) => Array.isArray(a) && a.length === n && new Set(a).size === n &&
      a.every(i => Number.isSafeInteger(i) && i >= 0 && i < n);
    const xyz = (a: any) => Array.isArray(a) && a.length === n && a.every(p => Array.isArray(p) &&
      p.length === 3 && p.every(Number.isFinite));
    const statuses: Record<string, number> = { 'success': 1, 'conformer-unavailable': 2,
      'minimization-did-not-converge': 3, 'nonfinite-initial-energy': 4,
      'nonfinite-minimized-energy': 5, 'runtime-error': 6, 'nonfinite-energy-change': 7 };
    for (const [index, a] of v.attempts.entries()) {
      check(a.seed === index + 1 && Object.hasOwn(statuses, a.status) && statuses[a.status] === a.statusCode);
      if (a.status !== 'success') {
        exact(a, ['seed','status','statusCode','minimizerReturnCode','mappingRejection','generated']);
        let stage: string | null = null;
        if (a.mappingRejection !== null) {
          const matched = ['generated','field-created','minimized'].find(stage =>
            a.mappingRejection === stage + ':source-identity-or-energy-not-preserved');
          check(matched !== undefined);
          stage = matched!;
        }
        const hasGenerated = a.generated !== null;
        let hasEnergyRecheck = false;
        if (hasGenerated) {
          const g = a.generated;
          check(g && typeof g === 'object' && !Array.isArray(g));
          const hasRecheck = Object.hasOwn(g, 'energyRecheck');
          exact(g, ['preparation','initialCoordinates','initialSourceToNative', ...(hasRecheck ? ['energyRecheck','energyDifference'] : [])]);
          check(isPreparedSourceIndexReceipt(g.preparation,n) && xyz(g.initialCoordinates) && map(g.initialSourceToNative) &&
            canonical(g.preparation.sourceToPrepared) === canonical(g.initialSourceToNative) &&
            (!hasRecheck || (Number.isFinite(g.energyRecheck) && Number.isFinite(g.energyDifference) && g.energyDifference >= 0)));
          hasEnergyRecheck = hasRecheck;
        }
        switch (a.status) {
          case 'conformer-unavailable':
            check(a.minimizerReturnCode === null && stage === null && !hasGenerated);
            break;
          case 'minimization-did-not-converge':
            check(Number.isSafeInteger(a.minimizerReturnCode) && a.minimizerReturnCode !== 0 && stage === null && hasGenerated && !hasEnergyRecheck);
            break;
          case 'nonfinite-initial-energy':
            check(a.minimizerReturnCode === null && stage === null && hasGenerated && !hasEnergyRecheck);
            break;
          case 'nonfinite-minimized-energy':
          case 'nonfinite-energy-change':
            check(a.minimizerReturnCode === 0 && stage === null && hasGenerated && !hasEnergyRecheck);
            break;
          case 'runtime-error':
            check((a.minimizerReturnCode === null || a.minimizerReturnCode === 0) &&
              (a.minimizerReturnCode === null || hasGenerated));
            if (stage === 'generated') check(!hasGenerated && a.minimizerReturnCode === null);
            if (stage === 'field-created') check(hasGenerated && !hasEnergyRecheck && a.minimizerReturnCode === null);
            if (stage === 'minimized') check(hasGenerated && a.minimizerReturnCode === 0);
            break;
        }
        continue;
      }
      exact(a, ['seed','status','statusCode','initialEnergy','minimizedEnergy','energyChange','minimizerReturnCode',
        'sourceToNative','coordinatesAngstrom','generated','freshFieldEnergyTolerance','candidateSHA256']);
      const g = a.generated;
      exact(g, ['preparation','initialCoordinates','initialSourceToNative','energyRecheck','energyDifference']);
      check(map(a.sourceToNative) && map(g.initialSourceToNative) && xyz(a.coordinatesAngstrom) &&
        xyz(g.initialCoordinates) && isPreparedSourceIndexReceipt(g.preparation,n) &&
        canonical(g.preparation.sourceToPrepared) === canonical(g.initialSourceToNative) &&
        Number.isFinite(a.initialEnergy) && Number.isFinite(a.minimizedEnergy) && Number.isFinite(a.energyChange) &&
        a.energyChange === a.minimizedEnergy - a.initialEnergy && a.minimizerReturnCode === 0 &&
        Number.isFinite(g.energyRecheck) && g.energyDifference === Math.abs(g.energyRecheck - a.minimizedEnergy) &&
        g.energyDifference <= 1e-8 && a.freshFieldEnergyTolerance === 1e-8);
      const { candidateSHA256, ...candidate } = a;
      check(candidateSHA256 === await hash({captureSHA256: s.captureSHA256, molBlockSHA256: s.molBlockSHA256,
        graphSHA256: s.graphSHA256, method, frame, engine: v.engine, parameters: options, attempt: candidate}));
      good.push(a);
    }
    const selected = [...good].sort((a,b) => a.minimizedEnergy - b.minimizedEnergy || a.seed - b.seed)[0];
    check(v.outcome === (selected ? 'sampled-candidates' : 'unavailable-no-admissible-candidate') &&
      v.selectedSeed === (selected?.seed ?? null));
    evidence = freezeChain(copy(body));
  });
  check(opened && evidence);
  active(signal);
  const preferences = opened.project.revisions.at(-1)!.document.preferences;
  const v = evidence.result.outputs[0].artifact.value;
  const choice = readCandidateChoice(preferences, v, evidence.result.outputs[0].artifact.sha256);
  return freezeChain({ trust: 'integrity-checked-untrusted' as const, sourceCaptureTrust: 'caller-supplied-unverified' as const,
    scientificQualification: false as const, project, evidence, choice });
}

// Preferences are inert display data. The ensemble's selectedSeed remains its sampled minimum.
function readCandidateChoice(preferences: Record<string, unknown>, v: any, ensembleSHA256: string) {
  const p: any = preferences.chainBCandidateChoice;
  if (p === undefined) return { status: 'none' as const };
  const keys = ['version','seed','captureSHA256','graphSHA256','ensembleSHA256','candidateSHA256'];
  if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).length !== keys.length ||
    !keys.every(k => Object.hasOwn(p,k)) || p.version !== 1 || !Number.isSafeInteger(p.seed) ||
    !['captureSHA256','graphSHA256','ensembleSHA256','candidateSHA256'].every(k => typeof p[k] === 'string' && /^[a-f0-9]{64}$/.test(p[k])))
    return { status: 'invalid' as const };
  const a = v.attempts.find((a: any) => a.seed === p.seed && a.status === 'success');
  if (!a || p.captureSHA256 !== v.captureSHA256 || p.graphSHA256 !== v.graphSHA256 ||
    p.ensembleSHA256 !== ensembleSHA256 || p.candidateSHA256 !== a.candidateSHA256)
    return { status: 'unavailable' as const };
  return { status: 'valid' as const, seed: p.seed as number };
}

/** Save an explicitly chosen display preference in the portable project without changing scientific evidence. */
export async function withCapturedChainBChoice(project: string, seed: number, signal?: AbortSignal) {
  const inspected = await inspectCapturedChainBProject(project, signal);
  if (!Number.isSafeInteger(seed)) throw Object.assign(Error('Candidate preference is invalid.'), {code:'VALIDATION_FAILED'});
  const v = inspected.evidence.result.outputs[0].artifact.value;
  const a = v.attempts.find((a: any) => a.seed === seed && a.status === 'success');
  if (!a) throw Object.assign(Error('Candidate preference is unavailable.'), {code:'VALIDATION_FAILED'});
  const preference = { version:1, seed, captureSHA256:v.captureSHA256, graphSHA256:v.graphSHA256,
    ensembleSHA256:inspected.evidence.result.outputs[0].artifact.sha256, candidateSHA256:a.candidateSHA256 };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  const opened = await store.import(project, projectId);
  const doc = opened.project.revisions.at(-1)!.document;
  if (canonical(doc.preferences.chainBCandidateChoice ?? null) === canonical(preference)) return project;
  await store.save(projectId, opened.project.revision, { ...doc, preferences:{...doc.preferences, chainBCandidateChoice:preference} });
  active(signal);
  return store.export(projectId);
}

/** Read a single candidate as an inert, exact-number export. No native capability is issued. */
export async function selectCapturedChainBCandidate(project: string, seed: number, signal?: AbortSignal) {
  const inspected = await inspectCapturedChainBProject(project, signal);
  const v = inspected.evidence.result.outputs[0].artifact.value as any;
  const candidate = v.attempts.find((a: any) => a.seed === seed && a.status === 'success');
  check(candidate);
  return freezeChain({ kind: 'chain-b-candidate-selection@1', trust: 'integrity-checked-untrusted' as const,
    captureSHA256: v.captureSHA256, graphSHA256: v.graphSHA256, method: v.method, frame: v.frame,
    parameters: v.parameters, ensembleSHA256: inspected.evidence.result.outputs[0].artifact.sha256, candidate });
}
