import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { validateRDKitDescriptorInput } from '../../../dataviewer/solvers/adapters/rdkit-descriptors-contract.mjs';
import { runOpenChemLibMappedEnsemble } from '../../../dataviewer/solvers/adapters/openchemlib-ensemble-core.mjs';
import { validatePubChemCapture, projectPubChemCapture, type PubChemCapture } from './chain-a-study.ts';
import { prepareOCLSourceIndices } from './ocl-neighbour-preparation.ts';
import { executePlannedChain, freezeChain } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';

const method = 'openchemlib-9.26.0-source-mapped-ensemble-mmff94@1';
const frame = 'source-xyz-to-ocl-x-neg-y-neg-z@1';
const numbers: Record<string, number> = { H: 1, C: 6, N: 7, O: 8, F: 9, P: 15, S: 16, Cl: 17 };
const hash = (v: unknown) => sha256Text(canonical(v));
const fail = (message: string): never => { throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED' }); };
const require = (ok: unknown, message: string): void => { if (!ok) fail(message); };
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Host-only native capability. The host must bind OCL to the reviewed 9.26.0 artifact.
 * No serialized value can issue a prepared handle or select a runtime. */
export function createCapturedOpenChemLibService(OCL: any) {
  const owners = new WeakMap<object, { capture: PubChemCapture; molBlock: string; molBlockSHA256: string; graphSHA256: string;
    graph: ReturnType<typeof validateRDKitDescriptorInput>; prepared: any }>();
  require(typeof OCL?.Molecule?.fromMolfileWithAtomMap === 'function' &&
    typeof OCL?.ConformerGenerator === 'function' && typeof OCL?.ForceFieldMMFF94 === 'function',
    'Required public OpenChemLib API unavailable');

  function verifyGraph(m: any, indices: number[], graph: ReturnType<typeof validateRDKitDescriptorInput>, sourceFrame: boolean) {
    const n = graph.atomCount;
    require(m && m.getAllAtoms() === n && m.getAllBonds() === graph.bondCount &&
      indices.length === n && new Set(indices).size === n &&
      indices.every(i => Number.isInteger(i) && i >= 0 && i < n), 'Atom/bond count or index mismatch');
    for (let i = 0; i < n; i++) {
      const j = indices[i], atom = graph.atoms[i];
      require(m.getAtomicNo(j) === numbers[atom.element] && m.getAtomCharge(j) === 0 &&
        m.getAtomMass(j) === 0 && m.getAtomRadical(j) === 0 && m.getAtomParity(j) === 0,
        'Unsupported atom identity or stereochemistry');
      const xyz = [m.getAtomX(j), m.getAtomY(j), m.getAtomZ(j)];
      require(xyz.every(Number.isFinite), 'Nonfinite native coordinates');
      if (sourceFrame) {
        const [x,y,z] = atom.coordinates;
        require(xyz.every((v,k) => Math.abs(v - [x,-y,-z][k]) <= 0.0001), 'Parser frame mismatch');
      }
    }
    const bonds: number[][] = [];
    for (let b = 0; b < m.getAllBonds(); b++) {
      require(m.getBondParity(b) === 0, 'Unsupported bond stereochemistry');
      bonds.push([m.getBondAtom(0,b),m.getBondAtom(1,b),m.getBondOrder(b)]);
    }
    require(graph.bonds.every(b => bonds.some(([x,y,order]) => order === b.order &&
      ((x === indices[b.first-1] && y === indices[b.second-1]) ||
       (y === indices[b.first-1] && x === indices[b.second-1])))), 'Native bond identity mismatch');
  }

  function mapped(m: any, graph: ReturnType<typeof validateRDKitDescriptorInput>, observe?: (phase: string) => void): number[] {
    observe?.('API');
    require(typeof m?.getAtomMapNo === 'function' && typeof m.getAllAtoms === 'function', 'Mapped atom API unavailable');
    observe?.('COUNT');
    require(m.getAllAtoms() === graph.atomCount, 'Mapped atom count mismatch');
    const indices = Array<number>(graph.atomCount).fill(-1);
    observe?.('TAG');
    for (let i = 0; i < m.getAllAtoms(); i++) {
      const tag = m.getAtomMapNo(i);
      require(Number.isInteger(tag) && tag >= 1 && tag <= indices.length && indices[tag-1] === -1,
        'Missing, duplicate or foreign atom tag');
      indices[tag-1] = i;
    }
    observe?.('COVERAGE');
    require(indices.every(i => i >= 0), 'Incomplete atom tags');
    return indices;
  }

  async function prepare(raw: PubChemCapture) {
    inspectJson(raw, { maxBytes: 65536, maxDepth: 8, maxNodes: 256 });
    const capture = clone(raw);
    await validatePubChemCapture(capture);
    await projectPubChemCapture(capture);
    const ends = [...capture.sdf.matchAll(/^M  END(?:\r?\n|$)/gm)];
    require(ends.length === 1, 'Exactly one MOL block required');
    const end = ends[0], molBlock = capture.sdf.slice(0, end.index! + end[0].length);
    // Reuse the existing strict reduced V2000 record validator. It rejects source
    // atom maps, isotope/charge/stereo fields, property records and unsupported syntax.
    const graph = validateRDKitDescriptorInput({ molBlock });
    require(new Set(graph.atoms.map((a: any) => JSON.stringify(a.coordinates))).size === graph.atomCount,
      'Distinct source coordinates required for indexed parser verification');
    const parsed = OCL.Molecule.fromMolfileWithAtomMap(molBlock);
    const map = Array.from(parsed?.map ?? []) as number[];
    const preparation = prepareOCLSourceIndices(OCL, parsed.molecule, map,
      indices => verifyGraph(parsed.molecule, indices, graph, true));
    const native = parsed.molecule;
    require(typeof native.getCompactCopy === 'function' && typeof native.setAtomMapNo === 'function' && typeof native.getAtomMapNo === 'function',
      'Public atom-map bookkeeping unavailable');
    preparation.sourceToPrepared.forEach((index: number, source: number) => native.setAtomMapNo(index, source + 1));
    verifyGraph(native, mapped(native, graph), graph, true);
    const molBlockSHA256 = await sha256Text(molBlock);
    const graphSHA256 = await hash({ atoms: graph.atoms, bonds: graph.bonds });
    const receipt = freezeChain({ method, frame, sourceTrust: 'caller-supplied-unverified',
      captureSHA256: capture.sha256, molBlockSHA256, graphSHA256, preparation,
      sourceAtomCount: graph.atomCount, sourceBondCount: graph.bondCount,
      bookkeeping: 'Temporary source-index atom maps; source atom maps unsupported by reduced profile.' });
    const handle = Object.freeze({ receipt });
    owners.set(handle, { capture, molBlock, molBlockSHA256, graphSHA256, graph, prepared: native });
    return handle;
  }

  async function run(handle: object, options: { forceFieldTable: string; maxIterations: number; conformerCount: number }, signal?: AbortSignal) {
    const source = owners.get(handle);
    require(source, 'Original native prepared handle required');
    inspectJson(options, { maxBytes: 512, maxDepth: 2, maxNodes: 8 });
    const p = clone(options);
    require(Object.keys(p).length === 3 && ['MMFF94','MMFF94s','MMFF94s+'].includes(p.forceFieldTable) &&
      Number.isInteger(p.maxIterations) && p.maxIterations >= 50 && p.maxIterations <= 1000 &&
      Number.isInteger(p.conformerCount) && p.conformerCount >= 2 && p.conformerCount <= 4, 'Unsupported ensemble parameters');
    if (signal?.aborted) throw Object.assign(new Error('Cancelled before execution'), { code: 'CANCELLED' });
    const input = { capture: source!.capture, captureSHA256: source!.capture.sha256, molBlockSHA256: source!.molBlockSHA256, graphSHA256: source!.graphSHA256, method, frame };
    const definition = { schemaVersion: 1 as const, id: 'capturedOclEnsemble',
      nodes: [{ id: 'ensemble', operator: method, parameters: p, binding: { input: 'source' } }],
      outputs: ['ensemble'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 45000, runTimeoutMs: 45000 } };
    const plan = freezeChain({ definition, inputs: { source: input }, order: ['ensemble'],
      definitionSHA256: await hash(definition), inputsSHA256: await hash({ source: input }) });
    const result = await executePlannedChain(plan, async () => {
      const { graph, prepared } = source!;
      const copy = () => {
        const m = prepared.getCompactCopy();
        verifyGraph(m, mapped(m, graph), graph, true);
        return m;
      };
      const rejectedMappings = new Map<number, string>();
      const observations = new Map<number, { preparation: unknown; initialCoordinates: number[][];
        initialSourceToNative: number[]; energyRecheck?: number; energyDifference?: number }>();
      const readCoordinates = (m: any, indices: number[]) =>
        indices.map(i => [m.getAtomX(i), m.getAtomY(i), m.getAtomZ(i)]);
      const verify = (m: any, original: any, seed: number, stage: string, energy?: number) => {
        try {
          require(m === original, 'Conformer did not return the supplied molecule');
          let indices = mapped(m, graph);
          verifyGraph(m, indices, graph, false);
          if (stage === 'generated') {
            const beforePreparation = readCoordinates(m, indices);
            const preparation = prepareOCLSourceIndices(OCL, m, indices,
              next => verifyGraph(m, next, graph, false));
            indices = mapped(m, graph);
            const initialCoordinates = readCoordinates(m, indices);
            require(indices.every((v, i) => v === preparation.sourceToPrepared[i]) &&
              canonical(beforePreparation) === canonical(initialCoordinates), 'Prepared tag or coordinate mismatch');
            observations.set(seed, { preparation, initialCoordinates, initialSourceToNative: indices });
          } else if (stage === 'field-created') {
            const initial = observations.get(seed);
            require(initial && canonical(readCoordinates(m, indices)) === canonical(initial.initialCoordinates),
              'Force-field construction changed generated coordinates');
          } else if (stage === 'minimized') {
            const observation = observations.get(seed);
            require(observation && Number.isFinite(energy), 'Missing initial geometry or minimized energy');
            // The same native molecule, at its unrounded exported coordinates, is
            // independently loaded into a fresh field of the identical method/table.
            const exportedCoordinates = readCoordinates(m, indices);
            const fresh = new OCL.ForceFieldMMFF94(m, p.forceFieldTable).getTotalEnergy();
            const after = mapped(m, graph);
            verifyGraph(m, after, graph, false);
            const difference = Math.abs(fresh - energy!);
            if (Number.isFinite(fresh) && Number.isFinite(difference)) {
              observation!.energyRecheck = fresh;
              observation!.energyDifference = difference;
            }
            require(canonical(readCoordinates(m, after)) === canonical(exportedCoordinates) &&
              canonical(after) === canonical(indices) && Number.isFinite(fresh) && difference <= 1e-8,
              'Fresh-field energy or coordinate mismatch');
            observation!.energyRecheck = fresh;
            observation!.energyDifference = difference;
          }
        } catch {
          rejectedMappings.set(seed, stage + ':source-identity-or-energy-not-preserved');
          fail('Generated molecule does not preserve the declared source identity or energy');
        }
      };
      const ensemble = runOpenChemLibMappedEnsemble(OCL, p, copy, verify);
      const attempts = ensemble.attempts.map((a: any) => {
        if (a.status !== 'success') return { seed: a.seed, status: a.status, statusCode: a.statusCode,
          minimizerReturnCode: a.minimizerReturnCode, mappingRejection: rejectedMappings.get(a.seed) ?? null,
          generated: observations.get(a.seed) ?? null };
        const indices = mapped(a.molecule, graph);
        verifyGraph(a.molecule, indices, graph, false);
        const coordinatesAngstrom = indices.map(i => [a.molecule.getAtomX(i),a.molecule.getAtomY(i),a.molecule.getAtomZ(i)]);
        return { seed: a.seed, status: a.status, statusCode: a.statusCode, initialEnergy: a.initialEnergy,
          minimizedEnergy: a.minimizedEnergy, energyChange: a.energyChange,
          minimizerReturnCode: a.minimizerReturnCode, sourceToNative: indices, coordinatesAngstrom,
          generated: observations.get(a.seed), freshFieldEnergyTolerance: 1e-8 };
      });
      const boundAttempts = await Promise.all(attempts.map(async (attempt: any) =>
        attempt.status === 'success' ? { ...attempt, candidateSHA256: await hash({ captureSHA256: input.captureSHA256, molBlockSHA256: input.molBlockSHA256, graphSHA256: input.graphSHA256, method, frame,
          engine: 'OpenChemLib JS 9.26.0', parameters: p, attempt }) } : attempt));
      const value = { captureSHA256: input.captureSHA256, molBlockSHA256: input.molBlockSHA256,
        graphSHA256: input.graphSHA256, method, frame, engine: 'OpenChemLib JS 9.26.0', parameters: p, attempts: boundAttempts,
        coordinateFrame: 'OpenChemLib native frame; source-index order',
        outcome: ensemble.selected ? 'sampled-candidates' : 'unavailable-no-admissible-candidate',
        selectedSeed: ensemble.selected?.seed ?? null, energyUnits: 'kcal/mol', coordinateUnits: 'angstrom',
        unitBasis: 'Inherited existing OpenChemLib adapter convention; no physical calibration',
        freshFieldEnergyTolerance: 1e-8,
        scope: 'sample-relative generated candidates; coordinates are unrounded native readbacks' };
      return { value, receipt: { method, captureSHA256: input.captureSHA256, molBlockSHA256: input.molBlockSHA256,
        outputSHA256: await hash(value), coordinatePrecision: 'native-number-readback' } };
    }, signal);
    return result;
  }
  /** Inspect a mapped SMILES roundtrip without transferring coordinates or execution authority. */
  async function inspectMappedSmiles(handle: object, signal?: AbortSignal) {
    let phase = 'SOURCE';
    try {
      const source = owners.get(handle);
      require(source && !signal?.aborted, 'Original prepared source required');
      const mol = source!.prepared.getCompactCopy();
      verifyGraph(mol, mapped(mol, source!.graph), source!.graph, true);
      phase = 'SERIALIZE';
      require(typeof mol.toIsomericSmiles === 'function' && typeof OCL.Molecule.fromSmiles === 'function',
        'Mapped SMILES API unavailable');
      const smiles = mol.toIsomericSmiles({ includeMapping: true });
      require(typeof smiles === 'string' && smiles.length > 0 && smiles.length <= 8192, 'SMILES outside scope');
      phase = 'PARSE';
      const restored = OCL.Molecule.fromSmiles(smiles, { noCoordinates: true, makeHydrogenExplicit: true });
      restored.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);
      phase = 'MAP';
      const sourceToSmiles = mapped(restored, source!.graph, subphase => { phase = 'MAP_' + subphase; });
      phase = 'GRAPH';
      verifyGraph(restored, sourceToSmiles, source!.graph, false);
      phase = 'HYDROGEN';
      require(typeof restored.getImplicitHydrogens === 'function' &&
        sourceToSmiles.every(i => restored.getImplicitHydrogens(i) === 0),
        'Unmapped implicit hydrogen outside explicit source graph');
      require(!signal?.aborted, 'Inspection cancelled');
      phase = 'DIGEST';
      return freezeChain({ kind: 'captured-mapped-smiles@1', transform: 'ocl-isomeric-smiles-mapped-roundtrip@1',
        sourceCaptureTrust: 'caller-supplied-unverified', scientificQualification: false,
        captureSHA256: source!.capture.sha256, molBlockSHA256: source!.molBlockSHA256,
        graphSHA256: source!.graphSHA256, runtimeIdentity: 'OpenChemLib JS 9.26.0', smiles,
        smilesSHA256: await sha256Text(smiles), sourceToSmiles, coordinates: 'not-carried',
        scope: 'explicit-atom neutral nonstereochemical reduced graph' });
    } catch {
      throw Object.assign(new Error('Mapped SMILES inspection rejected.'), { code: signal?.aborted ? 'CANCELLED' : 'SMILES_' + phase });
    }
  }
  return Object.freeze({ prepare, run, inspectMappedSmiles });
}
