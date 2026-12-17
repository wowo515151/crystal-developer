import { inspectJson } from '../../contracts/src/json.ts';
import type { JsonRecord } from '../../contracts/generated/dtos.js';
import { nguyenSnSeCurveInputs, nguyenSnSeSourceSnapshotJson, nguyenSnSeSourceSnapshotSha256 } from '../../data/src/te-nguyen-snse-reference.mjs';
import { zhouSnSeElectricalCurveInputs, zhouSnSeSourceSnapshotJson, zhouSnSeSourceSnapshotSha256 } from '../../data/src/te-zhou-snse-reference.mjs';

// Project selections retain source bytes, never computed results or material joins.
export type SnSeReference = 'nguyen' | 'zhou';
const references = {
  nguyen: { id: 'reference:10.1186/s11671-018-2500-y:Bi6SnSe:parallel', snapshot: nguyenSnSeSourceSnapshotJson,
    snapshotPin: '20b88960df1f3c901c000404eba6634e99026851840679719e0d916b28bd9c0c', declaredPin: nguyenSnSeSourceSnapshotSha256,
    curves: nguyenSnSeCurveInputs, curvePins: ['339ca022f8728e8e79649fc7a72445808fd8c71cfee624db60e17b6002025b13',
      '74381e77e95e8391b699131623d79fd2d7f63c6f6161146522b3b68c1dd47c70', 'cea0596b823d91331935fecbabc03bba5aa6e68e8cc493b7b102fe40b820e665'] },
  zhou: { id: 'reference:10.1038/s41563-021-01064-6:Na003Sn0965Se:parallel', snapshot: zhouSnSeSourceSnapshotJson,
    snapshotPin: '4dbbb1e2f9157bc793c49dbd0af265427e67f03c0dc2d89651974892db3449f3', declaredPin: zhouSnSeSourceSnapshotSha256,
    curves: zhouSnSeElectricalCurveInputs, curvePins: ['984908758823e4d221a9847e7f41449966cc1fcd0f4f154afc6b7bc594911ab3',
      '883c00fb734b117f0935d02a2ad9e370d68d5c38a0fdb899c5ce7bf734a52a26'] },
} as const;
const kind = 'te-snse-source-reference-selection';
export interface SnSeReferenceReadback {
  readonly status: 'absent' | 'current' | 'stale' | 'invalid' | 'ambiguous';
  readonly capturedAtUTC?: string;
  readonly sourceSnapshotJson?: string;
  readonly sourceSnapshotSHA256?: string;
  readonly curveSHA256?: readonly string[];
  readonly reason?: string;
}
export interface SnSeReferenceSelection {
  readonly schemaVersion: 1;
  readonly kind: typeof kind;
  readonly id: string;
  readonly reference: SnSeReference;
  readonly capturedAtUTC: string;
  readonly sourceSnapshotJson: string;
  readonly sourceSnapshotSHA256: string;
  readonly curveInputs: readonly Readonly<{ id: string; json: string; sha256: string }>[];
  readonly scope: 'source-reference-only';
  readonly scientificAdmission: false;
}
const digestPattern = /^[a-f0-9]{64}$/u;
const validTime = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
async function sha256(text: string): Promise<string> {
  if (!globalThis.crypto?.subtle || typeof TextEncoder === 'undefined') throw new Error('Web Crypto SHA-256 is unavailable.');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
function isReference(value: unknown): value is SnSeReference { return value === 'nguyen' || value === 'zhou'; }
function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}

/** Select exact code-owned source bytes without calculating or joining a material. */
export async function buildSnSeReferenceSelection(reference: SnSeReference, capturedAtUTC = new Date().toISOString()): Promise<SnSeReferenceSelection> {
  if (!isReference(reference) || !validTime(capturedAtUTC)) throw new Error('A known reference and canonical UTC time are required.');
  const source = references[reference];
  if (source.declaredPin !== source.snapshotPin || await sha256(source.snapshot) !== source.snapshotPin || source.curves.length !== source.curvePins.length) {
    throw new Error('The reviewed source snapshot does not match its pin.');
  }
  const curveInputs = [];
  for (let index = 0; index < source.curves.length; index++) {
    const input = source.curves[index], json = JSON.stringify(input), sha = source.curvePins[index];
    if (await sha256(json) !== sha) throw new Error('A reviewed source curve does not match its pin.');
    curveInputs.push(Object.freeze({ id: input.id, json, sha256: sha }));
  }
  return Object.freeze({ schemaVersion: 1, kind, id: source.id, reference, capturedAtUTC,
    sourceSnapshotJson: source.snapshot, sourceSnapshotSHA256: source.snapshotPin, curveInputs: Object.freeze(curveInputs),
    scope: 'source-reference-only', scientificAdmission: false });
}

/** Verify retained source and curve bytes before displaying a selection as current. */
export async function inspectSnSeReferenceSelections(records: readonly JsonRecord[], reference: SnSeReference): Promise<SnSeReferenceReadback> {
  if (!isReference(reference) || !Array.isArray(records)) return { status: 'invalid', reason: 'A known reference and project records are required.' };
  try { inspectJson(records, { maxBytes: 8_388_608, maxDepth: 64, maxNodes: 200_000, maxArrayLength: 10_000, maxProperties: 1024 }); }
  catch { return { status: 'invalid', reason: 'Project records are not bounded JSON.' }; }
  const source = references[reference];
  const matches = records.filter(record => record && typeof record === 'object' && !Array.isArray(record)
    && (record.id === source.id || (record.kind === kind && record.reference === reference)));
  if (!matches.length) return { status: 'absent' };
  if (matches.length !== 1) return { status: 'ambiguous', reason: 'Multiple selections claim this reference; none was selected.' };
  const value = matches[0] as Record<string, unknown>;
  if (!exact(value, ['schemaVersion', 'kind', 'id', 'reference', 'capturedAtUTC', 'sourceSnapshotJson', 'sourceSnapshotSHA256', 'curveInputs', 'scope', 'scientificAdmission'])
    || value.schemaVersion !== 1 || value.kind !== kind || value.id !== source.id || value.reference !== reference || !validTime(value.capturedAtUTC)
    || value.scope !== 'source-reference-only' || value.scientificAdmission !== false
    || typeof value.sourceSnapshotJson !== 'string' || value.sourceSnapshotJson.length > 262_144
    || typeof value.sourceSnapshotSHA256 !== 'string' || !digestPattern.test(value.sourceSnapshotSHA256)
    || !Array.isArray(value.curveInputs) || value.curveInputs.length !== source.curves.length) {
    return { status: 'invalid', reason: 'The saved selection has an unsupported shape.' };
  }
  if (await sha256(value.sourceSnapshotJson) !== value.sourceSnapshotSHA256) return { status: 'invalid', reason: 'The saved source digest does not match.' };
  let current = source.declaredPin === source.snapshotPin && value.sourceSnapshotSHA256 === source.snapshotPin && value.sourceSnapshotJson === source.snapshot;
  for (let index = 0; index < value.curveInputs.length; index++) {
    const curve = value.curveInputs[index];
    if (!exact(curve, ['id', 'json', 'sha256']) || typeof curve.id !== 'string' || typeof curve.json !== 'string' || curve.json.length > 1_048_576
      || typeof curve.sha256 !== 'string' || !digestPattern.test(curve.sha256) || await sha256(curve.json) !== curve.sha256) {
      return { status: 'invalid', reason: 'A saved curve is incomplete or its digest does not match.' };
    }
    if (curve.id !== source.curves[index].id || curve.sha256 !== source.curvePins[index] || curve.json !== JSON.stringify(source.curves[index])) current = false;
  }
  if (!current) return { status: 'stale', capturedAtUTC: value.capturedAtUTC, reason: 'Saved source or curve bytes differ from the current reviewed reference; the saved record was preserved.' };
  return { status: 'current', capturedAtUTC: value.capturedAtUTC, sourceSnapshotJson: value.sourceSnapshotJson,
    sourceSnapshotSHA256: value.sourceSnapshotSHA256, curveSHA256: [...source.curvePins] };
}

/** Existing project records are append-only; stale or ambiguous selections are not replaced. */
export async function planSnSeReferenceSelection(records: readonly JsonRecord[], reference: SnSeReference) {
  const capture = await buildSnSeReferenceSelection(reference);
  const readback = await inspectSnSeReferenceSelections(records, reference);
  return { action: readback.status === 'absent' ? 'append' as const : readback.status === 'current' ? 'already-present' as const : 'conflict' as const,
    capture, readback };
}
