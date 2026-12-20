import { normalizeQftRHFInput } from '../../../dataviewer/solvers/adapters/qft-rhf-sto3g-contract.mjs';
import { runQftRHFSTO3G } from '../../../dataviewer/solvers/adapters/qft-rhf-sto3g-adapter.mjs';
import { canonical } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { executePlannedChain, freezeChain } from './chain-executor.ts';
import { validateUnsuccessfulChainNode } from './chain-outcome.ts';
import { sha256Text } from './sha256.ts';

// This independent reference input is not a Chain B output.
const original = '2\nH2 at0.735angstrom\nH 0 0 0\nH 0 0 0.735\n';
const normalized = '2\nH2 at0.735angstrom\nH 0.000000 0.000000 0.000000\nH 0.000000 0.000000 0.735000';
const sourceCommit = 'c82e243ed7324d488d46ab55031cff3575680d55';
const method = 'qft-rhf-sto3g-h2-reference@1';
const reference = Object.freeze({ totalEh: -1.116998996754004, toleranceEh: 2e-5, decompositionToleranceEh: 1e-8,
  source: 'https://qiskit-community.github.io/qiskit-nature/tutorials/01_electronic_structure.html' });
const tokens = new WeakSet();
const hash = value => sha256Text(canonical(value));
function requireEvidence(ok) {
  if (!ok) throw Object.assign(new Error('Fixed H2 reference evidence rejected.'), { code: 'VALIDATION_FAILED' });
}
function definition() {
  return { schemaVersion: 1, id: 'fixedH2Reference', nodes: [
    { id: 'singlePoint', operator: method, parameters: {}, binding: { input: 'reference' } }
  ], outputs: ['singlePoint'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 60000, runTimeoutMs: 65000 } };
}
async function declaration() {
  const input = { xyzText: original, charge: 0, multiplicity: 1, basis: 'STO-3G' };
  const parsed = normalizeQftRHFInput(input);
  requireEvidence(parsed.xyzText === normalized && parsed.atomCount === 2 && parsed.electronCount === 2);
  return { source: { id: 'fixture:qft-h2-z-reference', version: '1', origin: 'code-owned-reference-input' },
    originalXYZ: original, originalSHA256: await sha256Text(original), normalizedXYZ: normalized,
    normalizedSHA256: await sha256Text(normalized), sourceToInput: [0, 1],
    coordinateUnits: 'angstrom', charge: 0, multiplicity: 1, method: 'RHF', basis: 'STO-3G',
    engineCommit: sourceCommit, reference };
}
function checkResult(result) {
  const p = result?.provenance, metrics = result?.metrics;
  requireEvidence(p && p.sourceCommit === sourceCommit && p.method === 'Restricted Hartree–Fock single-point calculation' &&
    p.basis === 'STO-3G' && p.charge === 0 && p.multiplicity === 1 && p.converged === true &&
    p.atomCount === 2 && p.electronCount === 2 && Number.isSafeInteger(p.iterations) && p.iterations > 0 &&
    p.geometryOptimization === false && p.energyUnits === 'Eh' && p.coordinateUnits === 'angstrom' &&
    result.structure?.format === 'xyz' && result.structure.data === normalized && Array.isArray(metrics));
  const metric = label => {
    const rows = metrics.filter(m => m.label === label && m.units === 'Eh');
    requireEvidence(rows.length === 1 && Number.isFinite(rows[0].value)); return rows[0].value;
  };
  const total = metric('RHF total energy (electronic + nuclear)'), electronic = metric('Electronic energy'),
    nuclear = metric('Nuclear repulsion energy');
  requireEvidence(Math.abs(total - electronic - nuclear) <= reference.decompositionToleranceEh &&
    Math.abs(total - reference.totalEh) <= reference.toleranceEh);
}
/** Only this host can issue an executable token. No B candidate is admitted. */
export function selectFixedH2Reference() {
  const token = Object.freeze({ kind: 'native-fixed-h2-reference' }); tokens.add(token); return token;
}
export async function runFixedH2Reference(token, signal) {
  requireEvidence(tokens.has(token));
  const inputs = { reference: await declaration() }, def = definition();
  const plan = freezeChain({ definition: def, inputs, order: ['singlePoint'],
    definitionSHA256: await hash(def), inputsSHA256: await hash(inputs) });
  return executePlannedChain(plan, async (_node, _parent, taskSignal) => {
    const result = await runQftRHFSTO3G({ xyzText: original, charge: 0, multiplicity: 1, basis: 'STO-3G' }, { signal: taskSignal });
    checkResult(result);
    return { value: result, receipt: { method, inputSHA256: await hash(inputs.reference), outputSHA256: await hash(result),
      geometryEvidence: 'supplied-normalized-only', scientificAdmission: false } };
  }, signal);
}
/** Inspect only. A parsed packet cannot acquire a token or restart a run. */
export async function inspectFixedH2Reference(raw) {
  inspectJson(raw, { maxBytes: 32768, maxDepth: 16, maxNodes: 1024 });
  const r = JSON.parse(JSON.stringify(raw));
  const exact = (v, keys) => requireEvidence(v && typeof v === 'object' && !Array.isArray(v) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k)));
  exact(r, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
  const def = definition(), inputs = { reference: await declaration() };
  requireEvidence(r.schemaVersion === 1 && r.executionKind === 'native' && canonical(r.definition) === canonical(def) &&
    canonical(r.inputs) === canonical(inputs) && r.definitionSHA256 === await hash(def) && r.inputsSHA256 === await hash(inputs) &&
    Array.isArray(r.results) && r.results.length === 1 && canonical(r.outputs) === canonical(r.results));
  const node = r.results[0]; requireEvidence(node.id === 'singlePoint');
  if (node.status === 'succeeded') {
    exact(node, ['id','status','artifact','receipt']); exact(node.artifact, ['sha256','value']);
    checkResult(node.artifact.value);
    requireEvidence(node.artifact.sha256 === await hash(node.artifact.value) && canonical(node.receipt) === canonical({
      method, inputSHA256: await hash(inputs.reference), outputSHA256: node.artifact.sha256,
      geometryEvidence: 'supplied-normalized-only', scientificAdmission: false }));
  } else validateUnsuccessfulChainNode(node);
  return freezeChain({ trust: 'integrity-checked-untrusted', result: r });
}
