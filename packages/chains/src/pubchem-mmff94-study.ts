import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze } from '../../imports/src/json.ts';
import { sha256Text } from './sha256.ts';
import { preparePubChemMMFF94Input } from './pubchem-mmff94-selection.ts';
import { validateSolverResult } from '../../../dataviewer/solvers/adapter-contract.mjs';

const kind = 'pubchem-mmff94-caller-study';
const hash = (value: unknown) => sha256Text(canonical(value));
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Invalid retained MMFF94 study.'), { code: 'VALIDATION_FAILED' });
}
function exact(value: any, keys: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}

/** Integrity and input agreement only. Imported results remain caller-unverified. */
export async function inspectPubChemMMFF94Study(raw: unknown) {
  inspectJson(raw, { maxBytes: 1048576, maxDepth: 32, maxNodes: 50000, maxArrayLength: 10000 });
  const r = raw as any;
  exact(r, ['kind','version','trust','capture','cid','input','result','binding','sha256']);
  check(r.kind === kind && r.version === 1 && r.trust === 'caller-unverified' && typeof r.sha256 === 'string');
  const selection = await preparePubChemMMFF94Input(r.capture, r.cid, true);
  check(selection.status === 'input-ready' && canonical(selection.input) === canonical(r.input));
  const result = validateSolverResult(r.result), p = result.provenance;
  check(p.engine === 'OpenChemLib JS' && p.version === '9.26.0' && p.forceFieldTable === 'MMFF94' &&
    p.method === 'MMFF94 molecular mechanics geometry minimization' && p.conformerSeed === 1 &&
    p.maxIterations === selection.input!.maxIterations && p.funcTol === 1e-6 && p.gradTol === 1e-4 &&
    p.minimizerReturnCode === 0 && result.structure?.format === 'xyz');
  const metric = (label: string) => result.metrics.filter((m: any) => m.label === label);
  check(metric('Minimized MMFF94 total energy').length === 1 && metric('Minimizer return code').length === 1 &&
    metric('Minimizer return code')[0].value === 0);
  const binding = { captureSHA256: await hash(r.capture), inputSHA256: await hash(r.input),
    propertiesSHA256: selection.provenance.propertiesSha256, resultSHA256: await hash(result) };
  check(canonical(binding) === canonical(r.binding));
  const { sha256, ...body } = r;
  check(await hash(body) === sha256 && canonical(result) === canonical(r.result));
  return freeze({ ...body, sha256 });
}

export async function createPubChemMMFF94Study(capture: unknown, cid: string, input: unknown, rawResult: unknown) {
  const selection = await preparePubChemMMFF94Input(capture, cid, true);
  check(selection.status === 'input-ready' && canonical(selection.input) === canonical(input));
  const result = validateSolverResult(rawResult);
  const binding = { captureSHA256: await hash(capture), inputSHA256: await hash(input),
    propertiesSHA256: selection.provenance.propertiesSha256, resultSHA256: await hash(result) };
  const body = { kind, version: 1, trust: 'caller-unverified', capture, cid, input, result, binding };
  return inspectPubChemMMFF94Study({ ...body, sha256: await hash(body) });
}

export async function inspectPubChemMMFF94Studies(records: readonly unknown[]) {
  inspectJson(records, { maxBytes: 8388608, maxDepth: 40, maxNodes: 200000 });
  const rows = records.filter(row => row && typeof row === 'object' && (row as any).kind === kind);
  check(rows.length <= 16);
  const entries = [];
  for (const row of rows) {
    try { entries.push({ status: 'integrity-checked-caller-unverified' as const, record: await inspectPubChemMMFF94Study(row) }); }
    catch { entries.push({ status: 'invalid' as const }); }
  }
  return { entries, executed: false as const, authority: 'none' as const };
}
