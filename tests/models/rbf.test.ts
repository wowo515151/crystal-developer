import { evaluateRbf, gaussian, parseRbf, rbfFormat, rbfObjective, rbfSelection, type NumericalRbfModel } from '../../packages/models/src/rbf.ts';
type Observe = (name: string, work: () => void | Promise<void>) => Promise<void>;
function assert(value: unknown): asserts value { if (!value) throw new Error('Synthetic RBF assertion failed'); }
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
function rejected(work: () => unknown): void { let caught = false; try { work(); } catch { caught = true; } assert(caught); }
function close(actual: number, expected: number, tolerance = 5e-14): void { assert(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected))); }
export function handModel(): NumericalRbfModel {
  return { schemaVersion: 1, format: rbfFormat, scope: 'synthetic-numerical-foundation', descriptorSemantics: 'unassigned-vector-no-physical-domain',
    input: { dimensions: 2, means: [1, -2], scales: [2, 4], supportBounds: [{ min: -3, max: 5 }, { min: -6, max: 2 }] },
    kernel: { width: 1, centres: [[0, 0], [1, -1]], selection: rbfSelection }, affine: { means: [0.25, 0.5], scales: [0.5, 0.25], weights: [2, -3], intercept: 1 },
    output: { dimensions: 1, unit: 'unassigned', minimum: -100, maximum: 100 }, training: { rows: 4, uniqueVectors: 4, requestedLandmarks: 2, vectorSHA256: 'a'.repeat(64), fittingSHA256: 'b'.repeat(64), regularization: 0.1, baseline: 0, objective: rbfObjective, objectiveValue: 0, relativeResidual: 0 } };
}
export async function runRbfChecks(test: Observe) {
  await test('Gaussian scalar and vector cases match independent Decimal references', () => {
    close(gaussian([1], [0], 1), Number('0.606530659712633423603799534991180453441918135487186955682892158735056519413748423998647612'));
    close(gaussian([2], [0], 1), Number('0.135335283236612691893999494972484403407631545909575881468158872654073374101487689937098123'));
    close(gaussian([1, 2], [-1, 0], 2), Number('0.367879441171442321595523770161460867445811131031767834507836801697461495744899803357147274'));
  });
  await test('two normalizers and affine loop match independent 90 digit Decimal expression', () => {
    const result = evaluateRbf(handModel(), [3, -2]); assert(result.status === 'evaluated');
    close(result.value, Number('1.14775472229893261116960372007055637246465491610250435453686273011954784469001260801081910'));
    assert(!result.nativeAdmission && !result.scientificAdmission);
  });
  await test('Gaussian underflow zero and identity one are legal numerical basis values', () => { assert(gaussian([-1e6], [1e6], 1e-6) === 0 && gaussian([1e6], [1e6], 1e-6) === 1); });
  await test('input support is inclusive and unsupported vectors abstain without clipping', () => {
    assert(evaluateRbf(handModel(), [-3, -6]).status === 'evaluated'); assert(evaluateRbf(handModel(), [5, 2]).status === 'evaluated');
    const result = evaluateRbf(handModel(), [5.000000000000001, 2]); assert(result.status === 'abstained' && result.reason === 'INPUT_OUT_OF_SUPPORT');
  });
  await test('Gaussian dimensions width and finite numeric bounds reject', () => {
    for (const width of [0, -1, 1e-7, 1e7, NaN, Infinity, true]) rejected(() => gaussian([0], [0], width));
    for (const row of [[], Array(33).fill(0), [1e7], [Infinity]]) rejected(() => gaussian(row, [0], 1));
    rejected(() => gaussian([0], [0, 0], 1)); assert(gaussian([0], [0], 1e6) === 1);
  });
  await test('closed RBF format cannot alias affine models physical units or scientific authority', () => {
    for (const mutate of [(m: Record<string, unknown>) => { m.format = 'affine-f64-v1'; }, (m: Record<string, unknown>) => { m.scope = 'candidate-prediction'; }, (m: Record<string, unknown>) => { m.approval = true; }, (m: Record<string, unknown>) => { m.schemaVersion = 2; }]) {
      const model = clone(handModel()) as unknown as Record<string, unknown>; mutate(model); rejected(() => parseRbf(model));
    }
    const model = handModel(); (model.output as unknown as Record<string, unknown>).unit = 'eV/atom'; rejected(() => parseRbf(model));
  });
  await test('model dimensions centres scales and duplicate landmarks are bounded', () => {
    for (const mutate of [(m: NumericalRbfModel) => { m.input.dimensions = 33; }, (m: NumericalRbfModel) => { m.input.scales[0] = 0; }, (m: NumericalRbfModel) => { m.kernel.centres[1] = [0, 0]; }, (m: NumericalRbfModel) => { m.kernel.centres[0][0] = 3; }, (m: NumericalRbfModel) => { m.kernel.centres = Array.from({ length: 17 }, () => [0, 0]); }, (m: NumericalRbfModel) => { m.affine.weights.push(0); }]) {
      const model = handModel(); mutate(model); rejected(() => parseRbf(model));
    }
  });
  await test('maximum 32 dimensions and 16 distinct landmarks evaluate within fixed scalar work', () => {
    const model = handModel(); model.input = { dimensions: 32, means: Array(32).fill(0), scales: Array(32).fill(1), supportBounds: Array.from({ length: 32 }, () => ({ min: -1, max: 1 })) };
    model.kernel.centres = Array.from({ length: 16 }, (_, i) => Array(32).fill(-1 + 2 * i / 15));
    model.affine = { means: Array(16).fill(0), scales: Array(16).fill(1), weights: Array(16).fill(1 / 16), intercept: 0 };
    model.training.rows = model.training.uniqueVectors = model.training.requestedLandmarks = 16;
    const result = evaluateRbf(model, Array(32).fill(0)); assert(result.status === 'evaluated' && result.basis.length === 16 && Number.isFinite(result.value));
  });
  await test('training metadata counts hashes residual objective and one output are closed', () => {
    for (const mutate of [(m: NumericalRbfModel) => { m.training.rows = 513; }, (m: NumericalRbfModel) => { m.training.uniqueVectors = 1; }, (m: NumericalRbfModel) => { m.training.vectorSHA256 = 'bad'; }, (m: NumericalRbfModel) => { m.training.relativeResidual = 1e-5; }, (m: NumericalRbfModel) => { m.training.regularization = 0; }, (m: NumericalRbfModel) => { m.affine.means[0] = 2; }]) { const model = handModel(); mutate(model); rejected(() => parseRbf(model)); }
    const model = handModel(); (model.output as unknown as Record<string, unknown>).dimensions = 2; rejected(() => parseRbf(model));
  });
  await test('normalization range and output limits abstain with explicit reasons', () => {
    const model = handModel(); model.input.scales[0] = 1e-100; model.kernel.centres = [[0, 0], [0, -1]];
    const a = evaluateRbf(model, [3, -2]); assert(a.status === 'abstained' && a.reason === 'NORMALIZATION_RANGE');
    const other = handModel(); other.output.minimum = other.output.maximum = 0; const b = evaluateRbf(other, [3, -2]); assert(b.status === 'abstained' && b.reason === 'OUTPUT_NUMERIC_OR_DECLARED_RANGE');
  });
  await test('affine numeric extremes cannot become favorable finite outputs', () => {
    const model = handModel(); model.affine.weights = [1e100, 0]; model.affine.scales[0] = 1e-100;
    const a = evaluateRbf(model, [3, -2]); assert(a.status === 'abstained' && a.reason === 'OUTPUT_NUMERIC_OR_DECLARED_RANGE');
    const small = handModel(); small.affine.weights = [1e-300, 0]; small.affine.scales[0] = 1e100;
    const b = evaluateRbf(small, [3, -2]); assert(b.status === 'abstained' && b.reason === 'NUMERIC_UNDERFLOW');
    const normalized = handModel(); normalized.kernel.width = 1e-6; normalized.affine.means[0] = 1e-300; normalized.affine.scales[0] = 1e100;
    const c = evaluateRbf(normalized, [5, 2]); assert(c.status === 'abstained' && c.reason === 'NUMERIC_UNDERFLOW');
  });
  await test('unsafe JSON accessors nonfinite values and oversized bodies are rejected inertly', () => {
    let called = 0; rejected(() => parseRbf({ get schemaVersion() { called++; return 1; } })); assert(called === 0);
    const model = handModel(); model.affine.intercept = NaN; rejected(() => parseRbf(model));
    rejected(() => parseRbf({ padding: 'x'.repeat(131073) })); rejected(() => evaluateRbf(handModel(), [true, 0]));
  });
  await test('parsed snapshots and result basis are frozen without mutating source aliases', () => {
    const model = handModel(), parsed = parseRbf(model), before = JSON.stringify(model); model.affine.intercept = 99;
    assert(parsed.affine.intercept === 1 && Object.isFrozen(parsed.kernel.centres[0]));
    const result = evaluateRbf(parsed, [3, -2]); assert(result.status === 'evaluated' && Object.isFrozen(result.basis));
    assert(before !== JSON.stringify(model) && !Object.hasOwn(result, 'modelSHA256') && !Object.hasOwn(result, 'approval'));
  });
}
interface ParityFixtures {
  schema: 1; scope: string; gaussians: { left: number[]; right: number[]; width: number; decimal90: string }[];
  handModel: NumericalRbfModel; handOracles: { vector: number[]; decimal90: string }[]; fittedModel: NumericalRbfModel;
  fittedQueries: { vector: number[]; python: { status: string; reason?: string; value?: number; basis?: number[] } }[];
}
export async function runRbfParityChecks(raw: unknown, test: Observe) {
  const f = raw as ParityFixtures;
  await test('first party Python Gaussian fixtures match Decimal and TypeScript kernel', () => {
    assert(f.schema === 1 && f.scope === 'synthetic-only-no-real-training-or-scientific-admission' && f.gaussians.length === 6);
    for (const row of f.gaussians) close(gaussian(row.left, row.right, row.width), Number(row.decimal90));
  });
  await test('first party Python hand affine fixtures match independent Decimal expressions', () => {
    assert(f.handOracles.length === 3); for (const row of f.handOracles) { const result = evaluateRbf(f.handModel, row.vector); assert(result.status === 'evaluated'); close(result.value, Number(row.decimal90)); }
  });
  await test('synthetic Python fitted numerical models have matching native basis predictions and abstentions', () => {
    assert(f.fittedQueries.length === 5); for (const row of f.fittedQueries) { const result = evaluateRbf(f.fittedModel, row.vector); assert(result.status === row.python.status);
      if (result.status === 'evaluated') { close(result.value, row.python.value!); assert(result.basis.length === row.python.basis!.length); result.basis.forEach((value, i) => close(value, row.python.basis![i])); }
      else assert(result.reason === row.python.reason);
    }
  });
}
