import { teBi2Te3CurveInputs, teBi2Te3SourceSnapshot, teBi2Te3SourceSnapshotJson, teBi2Te3SourceSnapshotSha256 } from '../../data/src/te-bi2te3-reference.mjs';
import { calculateMatchedThermoelectric } from './derive.ts';
import { NativeThermoelectricAuthority } from './curves.ts';
import type { CanonicalTransportCurve, TransportCurveInput, TransportCurveToken } from './types.ts';

const SNAPSHOT_SHA256 = '803889019ad135f126abc434004419fb821454e8d5f31643382ae2b3f4012e26';
const CURVE_SHA256 = Object.freeze([
  '74d590d3e74e0742f1b7441ae2737d57dfbc069adcee217e77270196eb505bf0',
  'dcd44dcc55125b0847bca49a1f5b6b9dde7dd52046d145016034c9800ee3c861',
  '1be1bd5ec6eb2acc89bdef15a143bcefd2d4a404c9c4dd2eec50dbde557bd444',
]);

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

function failure(message: string): Error { return new Error(message); }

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
  return Object.freeze({ sourceSnapshot: teBi2Te3SourceSnapshot, sourceSnapshotSHA256: SNAPSHOT_SHA256,
    curves: Object.freeze(curves), calculation, scope: 'source-reference-only', scientificAdmission: false });
}
