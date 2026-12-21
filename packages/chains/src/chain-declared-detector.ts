import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze, parseJSON } from '../../imports/src/json.ts';
import { evaluateDeclaredDetectorStudy, type DeclaredDetectorStudyRequest } from '../../detectors/src/declared-study.ts';
import { sha256Text } from './sha256.ts';

type Study = Awaited<ReturnType<typeof evaluateDeclaredDetectorStudy>>;
const hash = (value: unknown) => sha256Text(canonical(value));
function requireStudy(condition: unknown): asserts condition {
  if (!condition) throw Object.assign(new Error('Detector evidence is invalid.'), { code: 'VALIDATION_FAILED' });
}

/** Authored example only. Its source digest identifies the following declaration text. */
export const declaredDetectorExampleSource =
  'CrystalDeveloper authored synthetic detector example v1: external EQE 0.8 at 400 and 800 nm, 300 K, -1 V, 1 cm2.';
export function declaredDetectorExample(): DeclaredDetectorStudyRequest {
  const source = { id: 'source:synthetic-detector-workbench', version: '1',
    sha256: '6cebeb94ea115ba7aa6fbea8a686ae96610dce29c349981a8aeae5125ae561bb', origin: 'synthetic-fixture' as const };
  const spectrum = { schemaVersion: 1 as const, id: 'eqe:synthetic-workbench', quantity: 'eqe' as const,
    axis: 'nm' as const, wavelength: 'vacuum' as const, unit: '1' as const,
    samples: [{ x: 400, y: 0.8 }, { x: 800, y: 0.8 }],
    interpolation: { kind: 'linear' as const, maxGap: 400 },
    context: { temperatureK: 300, orientation: 'synthetic plane-normal', collection: 'external-qe-no-gain' as const,
      subGap: 'as-sampled-no-extension' as const }, source: { ...source } };
  const scenario = { schemaVersion: 1 as const, id: 'scenario:synthetic-workbench', version: '1',
    deviceId: 'device:synthetic-workbench', area: { value: 1, unit: 'cm2' as const }, thicknessM: 1e-6,
    temperatureK: 300, biasV: -1, orientation: 'synthetic plane-normal', gain: { kind: 'none' as const, value: 1 as const },
    responseConvention: 'external-eqe-linear-small-signal' as const, opticalPowerRangeW: { min: 0, max: 0.01 },
    electrical: { minHz: 0, maxHz: 1000, enbwHz: 100, response: 'constant-over-band-declared' as const },
    source: { ...source }, eqeBinding: { spectrumId: spectrum.id, sourceSHA256: source.sha256,
      deviceId: 'device:synthetic-workbench', biasV: -1, temperatureK: 300, orientation: 'synthetic plane-normal',
      areaM2: 0.0001, thicknessM: 1e-6 } };
  return { schemaVersion: 1, spectrum, scenario, point: { axis: 'nm', x: 500 }, illumination: null, noise: null };
}

/** Study JSON already contains the evaluator's input and result digests. Inspection is inert. */
export async function inspectDeclaredDetectorStudyText(text: string) {
  requireStudy(typeof text === 'string' && text.length <= 140000);
  const value = parseJSON(text);
  inspectJson(value, { maxBytes: 140000, maxDepth: 28, maxNodes: 8300, maxArrayLength: 1024, maxProperties: 64 });
  requireStudy(value && typeof value === 'object' && !Array.isArray(value));
  const study = value as Record<string, any>;
  requireStudy(Object.keys(study).sort().join(',') === 'input,inputSHA256,method,result,resultSHA256,schemaVersion'
    && study.schemaVersion === 1 && study.method === 'declared-detector-study-v1'
    && typeof study.inputSHA256 === 'string' && /^[a-f0-9]{64}$/.test(study.inputSHA256)
    && typeof study.resultSHA256 === 'string' && /^[a-f0-9]{64}$/.test(study.resultSHA256)
    && study.input && typeof study.input === 'object' && !Array.isArray(study.input)
    && study.input.scenario && typeof study.input.scenario.id === 'string'
    && typeof study.input.scenario.deviceId === 'string'
    && study.result && typeof study.result === 'object' && !Array.isArray(study.result));
  const { input, resultSHA256, ...body } = study;
  requireStudy(await hash(input) === study.inputSHA256 && await hash(body) === resultSHA256);
  return freeze(study) as Study;
}

export class DeclaredDetectorController {
  #generation = 0;
  #abort: AbortController | null = null;
  #study: Study | null = null;
  #imported: string | null = null;
  #busy = false;
  get state() { return { busy: this.#busy, study: this.#study, imported: this.#imported !== null }; }
  cancel() { this.#abort?.abort(); ++this.#generation; this.#abort = null; this.#busy = false; }
  invalidate() { this.cancel(); this.#study = null; this.#imported = null; }
  #begin() {
    this.cancel(); this.#abort = new AbortController(); this.#busy = true;
    return { generation: this.#generation, signal: this.#abort.signal };
  }
  #finish(generation: number) {
    if (generation === this.#generation) { this.#busy = false; this.#abort = null; }
  }
  async run(text: string) {
    requireStudy(typeof text === 'string' && text.length <= 32768);
    const request = parseJSON(text);
    inspectJson(request, { maxBytes: 32768, maxDepth: 12, maxNodes: 2048, maxArrayLength: 32, maxProperties: 32 });
    const { generation, signal } = this.#begin();
    try {
      const study = await evaluateDeclaredDetectorStudy(request, signal);
      if (generation !== this.#generation) return false;
      this.#study = study; this.#imported = null; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async inspect(text: string) {
    const { generation } = this.#begin();
    try {
      const study = await inspectDeclaredDetectorStudyText(text);
      if (generation !== this.#generation) return false;
      this.#study = study; this.#imported = text; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  export() {
    requireStudy(!this.#busy && this.#study);
    return this.#imported ?? JSON.stringify(this.#study);
  }
}
