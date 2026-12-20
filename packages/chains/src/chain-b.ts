import { prepareOCLSourceIndices, isPreparedSourceIndexReceipt } from './ocl-neighbour-preparation.ts';
import fixtures from '../../../solver-pipeline/ocl-identity-reference/fixtures.json' with { type: 'json' };
import { canonical } from '../../imports/src/json.ts';
import { sha256Text } from './sha256.ts';
import { executePlannedChain, freezeChain } from './chain-executor.ts';
import { inspectJson } from '../../contracts/src/json.ts';

const hashes = Object.freeze({ water: 'cce274f4f39bdb418281d6720a4c087f6c9ab0118bbc6b69babe612f52508f2a',
  methanol: 'bce8e73569d545544b5f99c4a4cfcbba61beef3a275566987c72854a0f030196' });
type CaseId = keyof typeof hashes;
const hash = (value: unknown) => sha256Text(canonical(value));
function requireEvidence(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Object.assign(new Error(reason), { code: 'OPERATOR_FAILED' });
}
const atomicNumber: Record<string, number> = { H: 1, C: 6, O: 8 };
const legacyMethod = 'openchemlib-9.26.0-fixed-mmff94@1';
const preparedMethod = 'openchemlib-9.26.0-neighbour-prepared-mmff94@2';
const transform = { id: 'rotate-x-180@1', diagonal: [1, -1, -1], determinant: 1 };
const tolerance = 1e-8;
function molfile(f: typeof fixtures.cases[number]) {
  const lines = [f.id, '  CrystalDeveloper  3D', '',
    `${String(f.atoms.length).padStart(3)}${String(f.bonds.length).padStart(3)}  0  0  0  0            999 V2000`];
  for (const atom of f.atoms) lines.push(atom.xyz.map(n => n.toFixed(4).padStart(10)).join('') + ' ' + atom.element.padEnd(3) + ' 0  0  0  0  0  0  0  0  0  0  0  0');
  for (const [a,b] of f.bonds) lines.push(`${String(a+1).padStart(3)}${String(b+1).padStart(3)}  1  0  0  0  0`);
  return lines.join('\n') + '\nM  END\n';
}
function reject(reason: string): never { throw Object.assign(new Error(reason), { code: 'VALIDATION_FAILED' }); }

/** Host-owned OCL module only. No serialized request can supply code or a module location. */
export function createFixedCoordinateChainB(OCL: any, report?: (entry: unknown) => void) {
  return createCoordinateChainB(OCL, report, false);
}

export function createPreparedCoordinateChainB(OCL: any, report?: (entry: unknown) => void) {
  return createCoordinateChainB(OCL, report, true);
}

function createCoordinateChainB(OCL: any, report: ((entry: unknown) => void) | undefined, prepared: boolean) {
  const method = prepared ? preparedMethod : legacyMethod;
  const chainId = prepared ? 'preparedChainB' : 'fixedChainB';
  if (typeof OCL?.Molecule?.fromMolfileWithAtomMap !== 'function' || typeof OCL?.ForceFieldMMFF94 !== 'function')
    throw new Error('OpenChemLib fixed-coordinate runtime unavailable');
  async function execute(ids: unknown, signal?: AbortSignal) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 2 || new Set(ids).size !== ids.length ||
      ids.some(id => typeof id !== 'string' || !Object.hasOwn(hashes, id))) reject('Only distinct owned fixtures are supported');
    const selected = [...ids] as CaseId[];
    const inputs: Record<string, { id: CaseId; molfile: string; sha256: string }> = {};
    for (const id of selected) {
      const f = fixtures.cases.find(item => item.id === id)!;
      const text = molfile(f), digest = await sha256Text(text);
      if (digest !== hashes[id]) reject('Owned fixture byte identity mismatch');
      inputs[id] = { id, molfile: text, sha256: digest };
    }
    const definition = { schemaVersion: 1 as const, id: chainId, nodes: selected.map(id => ({
      id, operator: method, parameters: {}, binding: { input: id }
    })), outputs: selected, limits: { maxNodes: 2, concurrency: 1, timeoutMs: 10000, runTimeoutMs: 25000 } };
    const plan = freezeChain({ definition, inputs, order: [...selected], definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
    return executePlannedChain(plan, async node => {
      const id = node.id as CaseId, source = inputs[id], f = fixtures.cases.find(item => item.id === id)!;
      const parsed = OCL.Molecule.fromMolfileWithAtomMap(source.molfile);
      const map: number[] = Array.from(parsed?.map ?? []), n = f.atoms.length;
      requireEvidence(parsed?.molecule && parsed.molecule.getAllAtoms() === n && map.length === n &&
        new Set(map).size === n && map.every(i => Number.isInteger(i) && i >= 0 && i < n), 'mapping');
      const parser = parsed.molecule;
      const rotated = f.atoms.map(a => [a.xyz[0], -a.xyz[1], -a.xyz[2]]);
      const read = (m: any, indices: number[]) => indices.map(i => [m.getAtomX(i), m.getAtomY(i), m.getAtomZ(i)]);
      const check = (m: any, indices: number[], expected: number[][]) => {
        requireEvidence(m.getAllAtoms() === n && m.getAllBonds() === f.bonds.length, 'graph-size');
        requireEvidence(indices.every((j,i) => m.getAtomicNo(j) === atomicNumber[f.atoms[i].element] &&
          m.getAtomCharge(j) === 0 && m.getAtomMass(j) === 0 && m.getAtomRadical(j) === 0 && m.getAtomParity(j) === 0), 'atom-identity');
        const bonds: number[][] = [];
        for (let b=0;b<m.getAllBonds();b++) {
          requireEvidence(m.getBondParity(b) === 0, 'bond-stereo');
          bonds.push([m.getBondAtom(0,b),m.getBondAtom(1,b),m.getBondOrder(b)]);
        }
        requireEvidence(f.bonds.every(([a,b]) => bonds.some(([x,y,o]) => o === 1 &&
          ((x === indices[a] && y === indices[b]) || (y === indices[a] && x === indices[b])))), 'bonds');
        const xyz = read(m, indices);
        requireEvidence(xyz.every((p: number[],i: number) => p.every((v,k) => Number.isFinite(v) && Math.abs(v-expected[i][k]) <= 1e-4)), 'coordinates');
        return xyz as number[][];
      };
      check(parser, map, rotated);
      report?.({ id, phase: 'parsed-graph', map, coordinates: read(parser, map) });
      const original = new OCL.Molecule(n, f.bonds.length);
      for (const a of f.atoms) { const j = original.addAtom(atomicNumber[a.element]);
        original.setAtomX(j,a.xyz[0]); original.setAtomY(j,a.xyz[1]); original.setAtomZ(j,a.xyz[2]); }
      for (const [a,b] of f.bonds) original.addBond(a,b,1);
      let originalMap: number[] = prepared ? Array.from({length:n},(_,i) => i) : Array.from(original.getHandleHydrogenMap());
      requireEvidence(originalMap.length === n && new Set(originalMap).size === n && originalMap.every(i => Number.isInteger(i) && i >= 0 && i < n), 'constructed-map');
      const sourceOrder = Array.from({length:n},(_,i) => i);
      check(original, sourceOrder, f.atoms.map(a => a.xyz));
      let preparation: any;
      if (prepared) {
        // Distinct source coordinates disambiguate the indexed identity check.
        const xyz = f.atoms.map(a => a.xyz);
        requireEvidence(xyz.every((p,i) => xyz.every((q,j) => i === j ||
          p.some((v,k) => Math.abs(v-q[k]) > 2e-4))), 'ambiguous-source-coordinates');
        const constructed = prepareOCLSourceIndices(OCL, original, sourceOrder,
          indices => { check(original, indices, xyz); });
        const parsed = prepareOCLSourceIndices(OCL, parser, map,
          indices => { check(parser, indices, rotated); });
        originalMap = constructed.sourceToPrepared;
        map.splice(0, map.length, ...parsed.sourceToPrepared);
        preparation = { constructed, parsed };
        report?.({ id, phase: 'public-neighbour-preparation', preparation });
      }
      const first = new OCL.ForceFieldMMFF94(original, 'MMFF94');
      const second = new OCL.ForceFieldMMFF94(parser, 'MMFF94');
      const actualOriginal = check(original, originalMap, f.atoms.map(a => a.xyz));
      const actualParser = check(parser, map, rotated);
      report?.({ id, phase: 'force-field-prepared', map, originalMap, actualOriginal, actualParser });
      const energy = first.getTotalEnergy(), parserEnergy = second.getTotalEnergy();
      report?.({ id, phase: 'energy-readback', energy: Number.isFinite(energy) ? energy : null,
        parserEnergy: Number.isFinite(parserEnergy) ? parserEnergy : null });
      requireEvidence(Number.isFinite(energy) && Number.isFinite(parserEnergy) && Math.abs(energy-parserEnergy) <= tolerance, 'energy-consistency');
      const evaluated = check(parser, map, rotated);
      check(original, originalMap, f.atoms.map(a => a.xyz));
      const value = { source, method, transform, sourceToNative: map, constructedSourceToNative: originalMap,
        sourceXYZ: f.atoms.map(a => a.xyz), parserXYZ: actualParser, evaluatedXYZ: evaluated,
        originalEvaluatedXYZ: actualOriginal, ...(prepared ? { preparation } : {}), energy, parserEnergy, tolerance,
        units: 'inherited native coordinate and energy conventions', selected: id };
      return { value, receipt: { method, sourceSHA256: source.sha256, transform,
        mappingSHA256: await hash({map, originalMap}), evaluatedSHA256: await hash(evaluated), outputSHA256: await hash(value) } };
    }, signal);
  }
  return Object.freeze({ execute });
}

/** Portable inspection checks bindings only and never evaluates or grants a native handle. */
export async function inspectFixedCoordinateChainB(raw: unknown) {
  return inspectCoordinateChainB(raw, false);
}

export async function inspectPreparedCoordinateChainB(raw: unknown) {
  return inspectCoordinateChainB(raw, true);
}

async function inspectCoordinateChainB(raw: unknown, prepared: boolean) {
  const method = prepared ? preparedMethod : legacyMethod;
  const chainId = prepared ? 'preparedChainB' : 'fixedChainB';
  inspectJson(raw, { maxBytes: 65536, maxDepth: 16, maxNodes: 4096, maxArrayLength: 32, maxProperties: 32 });
  const result = JSON.parse(JSON.stringify(raw));
  const fail = () => reject('Invalid fixed-coordinate evidence');
  const exact = (v: any, keys: string[]) => {
    if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).length !== keys.length || keys.some(k => !Object.hasOwn(v,k))) fail();
  };
  exact(result, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
  const ids = result.definition?.outputs;
  if (result.schemaVersion !== 1 || result.executionKind !== 'native' || !Array.isArray(ids) || !ids.length || ids.length > 2 ||
    new Set(ids).size !== ids.length || ids.some((id: unknown) => typeof id !== 'string' || !Object.hasOwn(hashes,id))) fail();
  const definition = { schemaVersion: 1, id: chainId, nodes: ids.map((id: CaseId) => ({ id, operator: method, parameters: {}, binding: { input: id } })),
    outputs: ids, limits: { maxNodes: 2, concurrency: 1, timeoutMs: 10000, runTimeoutMs: 25000 } };
  if (canonical(result.definition) !== canonical(definition) || result.definitionSHA256 !== await hash(definition) ||
    result.inputsSHA256 !== await hash(result.inputs) || !Array.isArray(result.results) || result.results.length !== ids.length ||
    canonical(result.outputs) !== canonical(result.results) || !result.inputs || Object.keys(result.inputs).length !== ids.length) fail();
  for (let i=0;i<ids.length;i++) {
    const id = ids[i] as CaseId, f = fixtures.cases.find(item => item.id === id)!, input = result.inputs[id];
    if (canonical(input) !== canonical({ id, molfile: molfile(f), sha256: hashes[id] }) || await sha256Text(input.molfile) !== hashes[id]) fail();
    const node = result.results[i];
    if (node.id !== id) fail();
    if (node.status !== 'succeeded') {
      exact(node, ['id','status','code']);
      if (!['failed','cancelled','timed-out','skipped'].includes(node.status) || typeof node.code !== 'string') fail();
      continue;
    }
    exact(node, ['id','status','artifact','receipt']); exact(node.artifact, ['sha256','value']);
    const v = node.artifact.value, r = node.receipt;
    exact(v, ['source','method','transform','sourceToNative','constructedSourceToNative','sourceXYZ','parserXYZ','evaluatedXYZ',
      'originalEvaluatedXYZ','energy','parserEnergy','tolerance','units','selected', ...(prepared ? ['preparation'] : [])]);
    const n = f.atoms.length, validMap = (m: any) => Array.isArray(m) && m.length === n && new Set(m).size === n &&
      m.every((x: number) => Number.isInteger(x) && x >= 0 && x < n);
    const xyz = f.atoms.map(a => a.xyz), rotated = xyz.map(([x,y,z]) => [x,-y,-z]);
    const near = (actual: any, expected: number[][]) => Array.isArray(actual) && actual.length === n && actual.every((p: any,i: number) =>
      Array.isArray(p) && p.length === 3 && p.every((x: number,k: number) => Number.isFinite(x) && Math.abs(x-expected[i][k]) <= 1e-4));
    if (node.artifact.sha256 !== await hash(v) || canonical(v.source) !== canonical(input) || v.method !== method ||
      canonical(v.transform) !== canonical(transform) || !validMap(v.sourceToNative) || !validMap(v.constructedSourceToNative) ||
      canonical(v.sourceXYZ) !== canonical(xyz) || !near(v.parserXYZ,rotated) || !near(v.evaluatedXYZ,rotated) ||
      !near(v.originalEvaluatedXYZ,xyz) || !Number.isFinite(v.energy) || !Number.isFinite(v.parserEnergy) ||
      Math.abs(v.energy-v.parserEnergy) > tolerance || v.tolerance !== tolerance || v.selected !== id ||
      v.units !== 'inherited native coordinate and energy conventions') fail();
    if (prepared) {
      exact(v.preparation, ['constructed','parsed']);
      const p = v.preparation;
      if (!isPreparedSourceIndexReceipt(p.constructed,n) || !isPreparedSourceIndexReceipt(p.parsed,n) ||
          canonical(p.constructed.sourceToCurrent) !== canonical(Array.from({length:n},(_,i) => i)) ||
          canonical(p.constructed.sourceToPrepared) !== canonical(v.constructedSourceToNative) ||
          canonical(p.parsed.sourceToPrepared) !== canonical(v.sourceToNative)) fail();
    }
    const expected = { method, sourceSHA256: hashes[id], transform,
      mappingSHA256: await hash({map:v.sourceToNative, originalMap:v.constructedSourceToNative}),
      evaluatedSHA256: await hash(v.evaluatedXYZ), outputSHA256: node.artifact.sha256 };
    if (canonical(r) !== canonical(expected)) fail();
  }
  return freezeChain({ trust: 'integrity-checked-untrusted' as const, result });
}
