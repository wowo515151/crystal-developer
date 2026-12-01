import { evaluateHybrid, evaluateStandardizedHybrid, hybridFormat, hybridLimits, hybridSelection, hybridWidthRule, hybridWork, parseHybrid, type HybridModel } from '../../packages/models/src/hybrid.ts';
type Observe = (name: string, work: () => void | Promise<void>) => Promise<void>;
function assert(value: unknown): asserts value { if (!value) throw new Error('Synthetic hybrid assertion failed'); }
function close(actual: number, expected: number): void { assert(Number.isFinite(actual) && Math.abs(actual - expected) <= 2e-13 * Math.max(1, Math.abs(expected))); }
function rejected(work: () => unknown): void { let caught = false; try { work(); } catch { caught = true; } assert(caught); }
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export function hybridHandModel(): HybridModel {
  return { schemaVersion: 1, format: hybridFormat,
    input: { dimensions: 2, means: [1, -2], scales: [2, 4], supportBounds: [[-3, 5], [-6, 2]] },
    kernel: { centres: [[0, 0], [1, -1]], width: 1, selection: hybridSelection, widthRule: hybridWidthRule },
    affine: { weights: [2, -3, 0.5, -0.25], intercept: -1 }, output: { unit: 'eV/atom', minimum: -50, maximum: 50 } };
}
export async function runHybridChecks(test: Observe) {
  await test('linear plus Gaussian terms match independent high precision expression', () => {
    const result = evaluateHybrid(hybridHandModel(), [3, -2]); assert(result.status === 'evaluated');
    close(result.value, 1.15163266492815835590094988374779511336);
    assert(!result.scientificAdmission && !result.nativeAdmission);
  });
  await test('linear zero kernel signed target and zero remain legitimate numbers', () => {
    const model = hybridHandModel(); model.kernel.centres = []; model.affine = { weights: [2, -3], intercept: 0 };
    const zero = evaluateHybrid(model, [1, -2]), signed = evaluateHybrid(model, [-1, -2]);
    assert(zero.status === 'evaluated' && zero.value === 0 && signed.status === 'evaluated' && signed.value === -2);
  });
  await test('standardized projection uses frozen normalizer exactly once', () => {
    const raw = evaluateHybrid(hybridHandModel(), [3, -2]), z = evaluateStandardizedHybrid(hybridHandModel(), [1, 0]);
    assert(raw.status === 'evaluated' && z.status === 'evaluated'); close(z.value, raw.value);
  });
  await test('raw and standardized support boundaries reject extrapolation without clipping', () => {
    for (const value of [[-3, -6], [5, 2]]) assert(evaluateHybrid(hybridHandModel(), value).status === 'evaluated');
    const raw = evaluateHybrid(hybridHandModel(), [5.01, 2]), z = evaluateStandardizedHybrid(hybridHandModel(), [2.01, 1]);
    assert(raw.status === 'abstained' && raw.reason === 'INPUT_OUT_OF_SUPPORT' && z.status === 'abstained' && z.reason === 'INPUT_OUT_OF_SUPPORT');
  });
  await test('closed format fields cannot convey admission or change output semantics', () => {
    for (const change of [(m: Record<string, unknown>) => { m.format = 'rbf-landmark-f64-v1'; }, (m: Record<string, unknown>) => { m.nativeAdmission = true; }, (m: Record<string, unknown>) => { m.schemaVersion = 2; }]) {
      const model = clone(hybridHandModel()) as unknown as Record<string, unknown>; change(model); rejected(() => parseHybrid(model));
    }
    const model = hybridHandModel(); (model.output as unknown as Record<string, unknown>).unit = 'eV'; rejected(() => parseHybrid(model));
  });
  await test('dimensions feature weights and kernel landmarks have exact shapes', () => {
    for (const change of [(m: HybridModel) => { m.input.dimensions = 0; }, (m: HybridModel) => { m.input.dimensions = 129; },
      (m: HybridModel) => { m.affine.weights.push(0); }, (m: HybridModel) => { m.kernel.centres[0].push(0); },
      (m: HybridModel) => { m.kernel.centres = Array.from({ length: 129 }, () => [0, 0]); }]) {
      const model = hybridHandModel(); change(model); rejected(() => parseHybrid(model));
    }
  });
  await test('kernel and scale constraints reject duplicate unsupported or malformed values', () => {
    for (const change of [(m: HybridModel) => { m.kernel.centres[1] = [0, 0]; }, (m: HybridModel) => { m.kernel.centres[0][0] = 3; },
      (m: HybridModel) => { m.input.scales[0] = 0; }, (m: HybridModel) => { m.kernel.width = 0; },
      (m: HybridModel) => { m.kernel.width = Infinity; }, (m: HybridModel) => { m.input.supportBounds[0] = [2, 5]; }]) {
      const model = hybridHandModel(); change(model); rejected(() => parseHybrid(model));
    }
  });
  await test('maximum128 dimensions and128 centres stay within bounded scalar work', () => {
    const model = hybridHandModel(), d = hybridLimits.dimensions, k = hybridLimits.landmarks;
    model.input = { dimensions: d, means: Array(d).fill(0), scales: Array(d).fill(1), supportBounds: Array.from({ length: d }, () => [-1, 1]) };
    model.kernel.centres = Array.from({ length: k }, (_, i) => Array(d).fill(-1 + 2 * i / (k - 1)));
    model.affine = { weights: Array(d + k).fill(0), intercept: -2 };
    const result = evaluateHybrid(model, Array(d).fill(0)); assert(result.status === 'evaluated' && result.value === -2);
    assert(hybridWork(model) === 16768);
  });
  await test('normalization overflow or underflow abstains before prediction', () => {
    const model = hybridHandModel(); model.input.scales[0] = 1e-100; model.kernel.centres = []; model.affine.weights = [1, 0]; model.kernel.width = 1;
    const overflow = evaluateHybrid(model, [3, -2]); assert(overflow.status === 'abstained' && overflow.reason === 'NORMALIZATION_RANGE');
    model.input.means[0] = 0; model.input.scales[0] = 1e100;
    const underflow = evaluateHybrid(model, [1e-300, -2]); assert(underflow.status === 'abstained' && underflow.reason === 'NORMALIZATION_RANGE');
  });
  await test('nonzero affine underflow and output violations cannot become favorable zero', () => {
    const model = hybridHandModel(); model.kernel.centres = []; model.affine = { weights: [1e-300, 0], intercept: 0 };
    const small = evaluateStandardizedHybrid(model, [1e-100, 0]); assert(small.status === 'abstained' && small.reason === 'AFFINE_NUMERIC_RANGE');
    model.affine = { weights: [1e100, 0], intercept: 0 };
    const large = evaluateHybrid(model, [3, -2]); assert(large.status === 'abstained' && large.reason === 'OUTPUT_NUMERIC_OR_DECLARED_RANGE');
  });
  await test('Gaussian underflow is a legal rounded basis zero', () => {
    const model = hybridHandModel(); model.kernel.width = 1e-6; model.affine = { weights: [0, 0, 1, 1], intercept: -2 };
    const result = evaluateHybrid(model, [5, 2]); assert(result.status === 'evaluated' && result.value === -2);
  });
  await test('data is inspected inertly before any accessor and result is immutable', () => {
    let calls = 0; rejected(() => parseHybrid({ get schemaVersion() { calls++; return 1; } })); assert(calls === 0);
    const model = parseHybrid(hybridHandModel()); assert(Object.isFrozen(model) && Object.isFrozen(model.kernel.centres[0]));
    const result = evaluateHybrid(model, [1, -2]); assert(Object.isFrozen(result));
  });
  await test('nonfinite sparse cyclic oversized and hidden fields reject', () => {
    const model = hybridHandModel(); model.affine.intercept = NaN; rejected(() => parseHybrid(model));
    rejected(() => parseHybrid({ padding: 'x'.repeat(hybridLimits.bytes + 1) }));
    const cyclic: unknown[] = []; cyclic.push(cyclic); rejected(() => parseHybrid(cyclic));
    rejected(() => evaluateHybrid(hybridHandModel(), Array(2))); rejected(() => evaluateHybrid(hybridHandModel(), [Infinity, 0]));
    const hidden = hybridHandModel(); Object.defineProperty(hidden, 'secret', { value: true, enumerable: false }); rejected(() => parseHybrid(hidden));
  });
}
export async function runHybridParity(raw: unknown, test: Observe) {
  const fixture = raw as { schemaVersion: number; model: HybridModel; cases: { vector: number[]; expected: string }[] };
  assert(fixture.schemaVersion === 1 && fixture.cases.length === 9);
  await test('nine independent Decimal90 hybrid fixtures match binary64 evaluator', () => {
    for (const item of fixture.cases) { const result = evaluateHybrid(fixture.model, item.vector); assert(result.status === 'evaluated'); close(result.value, Number(item.expected)); }
  });
}
