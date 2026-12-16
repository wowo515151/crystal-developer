import { teBi2Te3CurveInputs, teBi2Te3SourceSnapshot, teBi2Te3SourceSnapshotJson, teBi2Te3SourceSnapshotSha256 } from '../../data/src/te-bi2te3-reference.mjs';
import { inspectJson } from '../../contracts/src/json.ts';
import { calculateMatchedThermoelectric } from './derive.ts';
import { NativeThermoelectricAuthority } from './curves.ts';
import type { JsonRecord } from '../../contracts/generated/dtos.js';
import type { CanonicalTransportCurve, TransportCurveInput, TransportCurveToken } from './types.ts';

const SNAPSHOT_SHA256 = '803889019ad135f126abc434004419fb821454e8d5f31643382ae2b3f4012e26';
const CURVE_SHA256 = Object.freeze([
  '74d590d3e74e0742f1b7441ae2737d57dfbc069adcee217e77270196eb505bf0',
  'dcd44dcc55125b0847bca49a1f5b6b9dde7dd52046d145016034c9800ee3c861',
  '1be1bd5ec6eb2acc89bdef15a143bcefd2d4a404c9c4dd2eec50dbde557bd444',
]);
const CAPTURE_KIND = 'te-bi2te3-source-reference-capture';
const CAPTURE_ID = 'reference:10.1038/srep19129:Bi2Te3:out-of-plane:300K';
const issuedResults = new WeakSet<object>();

export interface TeBi2Te3SourceReferenceResult {
  readonly sourceSnapshot: typeof teBi2Te3SourceSnapshot;
  readonly sourceSnapshotSHA256: string;
  readonly curves: readonly Readonly<{
    readonly inputSHA256: string;
    readonly sourceInput: TransportCurveInput;
    readonly quantity: CanonicalTransportCurve['quantity'];
    readonly canonicalUnit: string;
    readonly identity: CanonicalTransportCurve['identity'];
    readonly context: CanonicalTransportCurve['context'];
    readonly method: CanonicalTransportCurve['method'];
    readonly relaxation: CanonicalTransportCurve['relaxation'];
    readonly electricalBoundary: CanonicalTransportCurve['electricalBoundary'];
    readonly uncertainty: CanonicalTransportCurve['uncertainty'];
    readonly normalization: CanonicalTransportCurve['normalization'];
    readonly samples: readonly Readonly<{ temperatureK: number; value: number | null; inputValue: number | null; sourceIndex: number }> [];
  }> [];
  readonly calculation: ReturnType<typeof calculateMatchedThermoelectric>;
  readonly scope: 'source-reference-only';
  readonly scientificAdmission: false;
}

export interface TeBi2Te3SourceReferenceCapture {
  readonly schemaVersion: 1;
  readonly kind: typeof CAPTURE_KIND;
  readonly id: typeof CAPTURE_ID;
  readonly capturedAtUTC: string;
  readonly sourceSnapshotJson: string;
  readonly sourceSnapshotSHA256: string;
  readonly curveInputs: readonly Readonly<{ id: string; json: string; sha256: string }>[];
  readonly resultJson: string;
  readonly resultSHA256: string;
}

export interface TeBi2Te3CaptureReadback {
  readonly status: 'absent' | 'current-inputs-result-unverified' | 'stale' | 'invalid' | 'ambiguous';
  readonly capturedAtUTC?: string;
  readonly sourceSnapshotMatchesCurrent?: boolean;
  readonly curveInputsMatchCurrent?: boolean;
  readonly resultDigestMatches?: boolean;
  readonly resultSHA256?: string;
  readonly reason?: string;
}

export interface TeBi2Te3CaptureSavePlan {
  readonly action: 'append' | 'already-present' | 'conflict';
  readonly capture: TeBi2Te3SourceReferenceCapture;
  readonly readback: TeBi2Te3CaptureReadback;
}

/** Tracks the lifetime of card actions across project and revision changes. */
export class TeBi2Te3CardActionGuard {
  private projectId = '';
  private revision = -1;
  private sequence = 0;
  private pending?: { token: number; action: 'calculate' | 'inspect' | 'save'; revision: number };
  private acceptedSaveRevision?: number;

  update(projectId: string, revision: number): boolean {
    if (this.projectId === projectId && this.revision === revision) return false;
    const ownSave = this.projectId === projectId && (this.acceptedSaveRevision === revision
      || (this.pending?.action === 'save' && this.revision === this.pending.revision && revision === this.pending.revision + 1));
    const changed = this.projectId !== '' && !ownSave;
    this.projectId = projectId; this.revision = revision;
    this.acceptedSaveRevision = undefined;
    if (!ownSave) { this.sequence++; this.pending = undefined; }
    return changed;
  }

  begin(action: 'calculate' | 'inspect' | 'save'): number | undefined {
    if (this.pending) return undefined;
    const token = ++this.sequence;
    this.pending = { token, action, revision: this.revision };
    return token;
  }

  current(token: number): boolean { return this.pending?.token === token; }
  atOriginalRevision(token: number): boolean { return this.current(token) && this.pending?.revision === this.revision; }
  acceptSave(token: number, revision: number): boolean {
    if (!this.current(token) || this.pending?.action !== 'save'
      || (revision !== this.pending.revision && revision !== this.pending.revision + 1)
      || (this.revision !== this.pending.revision && this.revision !== revision)) return false;
    if (revision !== this.revision) this.acceptedSaveRevision = revision;
    return true;
  }
  finish(token: number): void { if (this.current(token)) this.pending = undefined; }
  invalidate(): void { this.sequence++; this.pending = undefined; this.acceptedSaveRevision = undefined; }
}

function failure(message: string): Error { return new Error(message); }

function exactKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}

async function sha256(text: string): Promise<string> {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.subtle || typeof TextEncoder === 'undefined') throw failure('Web Crypto SHA-256 is unavailable.');
  const digest = await cryptoApi.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Re-admit the exact pinned source inputs and run the existing native exact-knot derive. */
export async function calculateTeBi2Te3OutOfPlaneReference(): Promise<TeBi2Te3SourceReferenceResult> {
  if (teBi2Te3SourceSnapshotSha256 !== SNAPSHOT_SHA256 || await sha256(teBi2Te3SourceSnapshotJson) !== SNAPSHOT_SHA256) {
    throw failure('The curated thermoelectric source snapshot did not match its reviewed pin.');
  }
  if (teBi2Te3CurveInputs.length !== CURVE_SHA256.length) throw failure('The reviewed source curve set is incomplete.');
  const inputTexts = teBi2Te3CurveInputs.map(input => JSON.stringify(input));
  for (let index = 0; index < inputTexts.length; index++) {
    if (await sha256(inputTexts[index]) !== CURVE_SHA256[index]) throw failure('A source curve did not match its reviewed pin.');
  }

  const approvals = CURVE_SHA256.map(curveSHA256 => ({ curveSHA256, scope: 'source-reference' as const }));
  const authority = new NativeThermoelectricAuthority(approvals, sha256);
  const tokens: TransportCurveToken[] = [];
  const canonicalCurves: CanonicalTransportCurve[] = [];
  for (const text of inputTexts) {
    const token = await authority.admit(text);
    tokens.push(token);
    canonicalCurves.push(authority.curve(token) as CanonicalTransportCurve);
  }
  const calculation = calculateMatchedThermoelectric(authority, tokens, { temperature: { value: 300, unit: 'K' } });
  const curves = canonicalCurves.map((curve, index) => Object.freeze({
    inputSHA256: CURVE_SHA256[index], sourceInput: teBi2Te3CurveInputs[index], quantity: curve.quantity, canonicalUnit: curve.unit,
    identity: curve.identity, context: curve.context, method: curve.method, relaxation: curve.relaxation,
    electricalBoundary: curve.electricalBoundary, uncertainty: curve.uncertainty, normalization: curve.normalization,
    samples: Object.freeze(curve.samples.map(point => Object.freeze({ ...point }))),
  }));
  const result = Object.freeze({ sourceSnapshot: teBi2Te3SourceSnapshot, sourceSnapshotSHA256: SNAPSHOT_SHA256,
    curves: Object.freeze(curves), calculation, scope: 'source-reference-only' as const, scientificAdmission: false as const });
  issuedResults.add(result);
  return result;
}

/** Build a portable inert capture only from an object returned by the pinned controller in this session. */
export async function buildTeBi2Te3SourceReferenceCapture(result: TeBi2Te3SourceReferenceResult,
  capturedAtUTC = new Date().toISOString()): Promise<TeBi2Te3SourceReferenceCapture> {
  if (!result || !issuedResults.has(result)) throw failure('Only the current pinned source-reference result can be captured.');
  if (typeof capturedAtUTC !== 'string' || !Number.isFinite(Date.parse(capturedAtUTC)) || new Date(capturedAtUTC).toISOString() !== capturedAtUTC) {
    throw failure('Capture time must be a canonical UTC timestamp.');
  }
  if (teBi2Te3SourceSnapshotSha256 !== SNAPSHOT_SHA256 || await sha256(teBi2Te3SourceSnapshotJson) !== SNAPSHOT_SHA256
    || result.sourceSnapshotSHA256 !== SNAPSHOT_SHA256 || result.scope !== 'source-reference-only' || result.scientificAdmission !== false) {
    throw failure('The result is not bound to the current code-owned source snapshot.');
  }
  const curveInputs = teBi2Te3CurveInputs.map((input, index) => ({ id: input.id, json: JSON.stringify(input), sha256: CURVE_SHA256[index] }));
  if (curveInputs.length !== CURVE_SHA256.length || result.curves.length !== CURVE_SHA256.length) throw failure('The reviewed source curve set is incomplete.');
  for (let index = 0; index < curveInputs.length; index++) {
    if (await sha256(curveInputs[index].json) !== CURVE_SHA256[index]
      || result.curves[index].inputSHA256 !== CURVE_SHA256[index]
      || result.curves[index].sourceInput.id !== curveInputs[index].id) throw failure('The result did not use the exact reviewed source curves.');
  }
  const resultJson = JSON.stringify(result);
  const capture = {
    schemaVersion: 1 as const, kind: CAPTURE_KIND, id: CAPTURE_ID, capturedAtUTC,
    sourceSnapshotJson: teBi2Te3SourceSnapshotJson, sourceSnapshotSHA256: SNAPSHOT_SHA256,
    curveInputs, resultJson, resultSHA256: await sha256(resultJson),
  };
  inspectJson(capture, { maxBytes: 512_000, maxDepth: 32, maxNodes: 20_000, maxArrayLength: 4096, maxProperties: 128 });
  return Object.freeze({ ...capture, curveInputs: Object.freeze(curveInputs.map(input => Object.freeze(input))) });
}

/** Verify exact current facts and curve bytes without trusting or evaluating the stored result. */
export async function inspectTeBi2Te3SourceReferenceCaptures(records: readonly JsonRecord[]): Promise<TeBi2Te3CaptureReadback> {
  if (!Array.isArray(records)) return { status: 'invalid', reason: 'Project records must be a JSON array.' };
  try { inspectJson(records, { maxBytes: 8_388_608, maxDepth: 64, maxNodes: 200_000, maxArrayLength: 10_000, maxProperties: 1024 }); }
  catch { return { status: 'invalid', reason: 'Project records are not bounded JSON.' }; }
  const candidates = records.filter(record => record && typeof record === 'object' && !Array.isArray(record)
    && (record.kind === CAPTURE_KIND || record.id === CAPTURE_ID));
  if (!candidates.length) return { status: 'absent' };
  if (candidates.length !== 1) return { status: 'ambiguous', reason: 'Multiple records claim this source reference; none was selected.' };
  const value = candidates[0] as Record<string, unknown>;
  const keys = ['schemaVersion', 'kind', 'id', 'capturedAtUTC', 'sourceSnapshotJson', 'sourceSnapshotSHA256', 'curveInputs', 'resultJson', 'resultSHA256'];
  if (!exactKeys(value, keys) || value.schemaVersion !== 1 || value.kind !== CAPTURE_KIND || value.id !== CAPTURE_ID
    || typeof value.capturedAtUTC !== 'string' || !Number.isFinite(Date.parse(value.capturedAtUTC))
    || new Date(value.capturedAtUTC).toISOString() !== value.capturedAtUTC
    || typeof value.sourceSnapshotJson !== 'string' || value.sourceSnapshotJson.length > 262_144
    || typeof value.sourceSnapshotSHA256 !== 'string'
    || !/^[a-f0-9]{64}$/u.test(value.sourceSnapshotSHA256)
    || !Array.isArray(value.curveInputs) || value.curveInputs.length !== CURVE_SHA256.length
    || typeof value.resultJson !== 'string' || value.resultJson.length > 512_000
    || typeof value.resultSHA256 !== 'string' || !/^[a-f0-9]{64}$/u.test(value.resultSHA256)) {
    return { status: 'invalid', reason: 'Saved source-reference record has an unknown or incomplete shape.' };
  }
  if (await sha256(value.sourceSnapshotJson) !== value.sourceSnapshotSHA256
    || await sha256(value.resultJson) !== value.resultSHA256) return { status: 'invalid', capturedAtUTC: value.capturedAtUTC, reason: 'A saved content digest does not match its exact text.' };
  let curvesCurrent = true;
  for (let index = 0; index < value.curveInputs.length; index++) {
    const curve = value.curveInputs[index];
    if (!exactKeys(curve, ['id', 'json', 'sha256']) || typeof curve.id !== 'string' || typeof curve.json !== 'string' || curve.json.length > 1_048_576
      || typeof curve.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(curve.sha256)) {
      return { status: 'invalid', capturedAtUTC: value.capturedAtUTC, reason: 'Saved source curve entry has an unknown or incomplete shape.' };
    }
    if (await sha256(curve.json) !== curve.sha256) return { status: 'invalid', capturedAtUTC: value.capturedAtUTC, reason: 'A saved curve digest does not match its exact text.' };
    const currentInput = teBi2Te3CurveInputs[index];
    if (curve.id !== currentInput.id || curve.sha256 !== CURVE_SHA256[index] || curve.json !== JSON.stringify(currentInput)) curvesCurrent = false;
  }
  const sourceCurrent = value.sourceSnapshotSHA256 === SNAPSHOT_SHA256 && value.sourceSnapshotJson === teBi2Te3SourceSnapshotJson;
  if (!sourceCurrent || !curvesCurrent) return { status: 'stale', capturedAtUTC: value.capturedAtUTC,
    sourceSnapshotMatchesCurrent: sourceCurrent, curveInputsMatchCurrent: curvesCurrent,
    resultDigestMatches: true, resultSHA256: value.resultSHA256,
    reason: 'Saved facts or curve bytes do not match the current code-owned source pins.' };
  return { status: 'current-inputs-result-unverified', capturedAtUTC: value.capturedAtUTC,
    sourceSnapshotMatchesCurrent: true, curveInputsMatchCurrent: true, resultDigestMatches: true,
    resultSHA256: value.resultSHA256,
    reason: 'Exact source and input bytes match; the stored result remains historical and its mathematics is unverified until explicit recomputation.' };
}

/** Plan one idempotent append; invalid, stale, or duplicate records are never rewritten. */
export async function planTeBi2Te3SourceReferenceCapture(records: readonly JsonRecord[],
  result: TeBi2Te3SourceReferenceResult): Promise<TeBi2Te3CaptureSavePlan> {
  const capture = await buildTeBi2Te3SourceReferenceCapture(result);
  const readback = await inspectTeBi2Te3SourceReferenceCaptures(records);
  if (readback.status === 'absent') return { action: 'append', capture, readback };
  if (readback.status === 'current-inputs-result-unverified' && readback.resultSHA256 === capture.resultSHA256) {
    return { action: 'already-present', capture, readback };
  }
  return { action: 'conflict', capture, readback };
}
