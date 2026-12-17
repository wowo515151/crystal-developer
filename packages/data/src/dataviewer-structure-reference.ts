import type { JsonRecord } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';

export const dataViewerStructureImportLimits = Object.freeze({ bytes: 512 * 1024, records: 20 });
const kind = 'dataviewer-structure-file-reference';
const schema = 'crystal-developer.structure-record.v1';
const formats = new Set(['cif', 'mmcif', 'sdf', 'mol', 'pdb', 'ent', 'xyz']);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const object = (value: unknown): value is JsonRecord => !!value && typeof value === 'object' && !Array.isArray(value);
const bytes = (text: string) => new TextEncoder().encode(text).byteLength;
const fail = (message: string): never => { throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED' }); };

export interface DataViewerStructureInspection {
  readonly envelope: JsonRecord;
  readonly bytes: number;
}

/** Interpret only the envelope. All provider, rights, geometry and URL claims remain unverified text. */
export function inspectDataViewerStructureFile(rawText: string): DataViewerStructureInspection {
  if (typeof rawText !== 'string' || bytes(rawText) > dataViewerStructureImportLimits.bytes) fail('Structure file exceeds the 512 KiB limit.');
  // The caller decodes UTF-8 with fatal=true and ignoreBOM=true, preserving the original BOM.
  inspectJson(rawText, { maxBytes: 4 * dataViewerStructureImportLimits.bytes });
  let parsed: unknown;
  try { parsed = JSON.parse(rawText.startsWith('\uFEFF') ? rawText.slice(1) : rawText); }
  catch { return fail('Choose a valid UTF-8 DataViewer structure-record JSON file.'); }
  inspectJson(parsed, { maxBytes: dataViewerStructureImportLimits.bytes, maxDepth: 24, maxNodes: 20000, maxArrayLength: 10000 });
  if (!object(parsed) || parsed.schema !== schema || typeof parsed.format !== 'string' || !formats.has(parsed.format)
    || typeof parsed.data !== 'string' || !parsed.data.length || !object(parsed.metadata)) {
    return fail('This file is not a supported DataViewer structure-record.v1 envelope.');
  }
  return { envelope: parsed, bytes: bytes(rawText) };
}

function body(projectId: string, revision: number, capturedAt: string, rawText: string, rawSHA256: string): JsonRecord {
  return { schema: 1, kind, id: kind + ':' + rawSHA256, capturedProjectId: projectId, capturedProjectRevision: revision, capturedAt,
    representation: 'exact-user-file-utf8', rawText, bytes: bytes(rawText), rawSHA256,
    rights: 'user-supplied-claims-unverified', scientificAdmission: false };
}
function projectIdentity(id: string, revision: number, capturedAt: string): void {
  if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,199}$/u.test(id)
    || !Number.isSafeInteger(revision) || revision < 1 || !Number.isFinite(Date.parse(capturedAt))) fail('Active project capture is incomplete.');
}

export async function verifyDataViewerStructureReference(value: unknown, hashText: (text: string) => Promise<string>) {
  if (!object(value)) return undefined;
  const keys = ['schema','kind','id','capturedProjectId','capturedProjectRevision','capturedAt','representation','rawText','bytes','rawSHA256','rights','scientificAdmission','recordSHA256'];
  if (Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))
    || value.kind !== kind || typeof value.capturedProjectId !== 'string' || typeof value.rawText !== 'string'
    || typeof value.capturedAt !== 'string' || typeof value.capturedProjectRevision !== 'number'
    || !digest(value.rawSHA256) || !digest(value.recordSHA256)) return undefined;
  try {
    projectIdentity(value.capturedProjectId, value.capturedProjectRevision, value.capturedAt);
    const inspection = inspectDataViewerStructureFile(value.rawText);
    if (await hashText(value.rawText) !== value.rawSHA256) return undefined;
    const expected = body(value.capturedProjectId, value.capturedProjectRevision, value.capturedAt, value.rawText, value.rawSHA256);
    const { recordSHA256, ...stored } = value;
    // Compare fields independently of the order used by a portable JSON exporter.
    if (Object.keys(expected).some(key => stored[key] !== expected[key])
      || await hashText(JSON.stringify(expected)) !== recordSHA256) return undefined;
    return { id: value.id as string, capturedProjectId: value.capturedProjectId, capturedProjectRevision: value.capturedProjectRevision,
      capturedAt: value.capturedAt, rawSHA256: value.rawSHA256, bytes: inspection.bytes, envelope: inspection.envelope };
  } catch { return undefined; }
}

export async function inspectDataViewerStructureReferences(records: readonly JsonRecord[], hashText: (text: string) => Promise<string>) {
  const candidates = records.filter(record => record.kind === kind);
  const references: NonNullable<Awaited<ReturnType<typeof verifyDataViewerStructureReference>>>[] = [];
  const issues: string[] = [];
  if (candidates.length > dataViewerStructureImportLimits.records) return { references, issues: ['Too many saved references; all remain preserved.'] };
  const counts = new Map<unknown, number>();
  for (const row of candidates) counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
  for (const row of candidates) {
    const verified = counts.get(row.id) === 1 ? await verifyDataViewerStructureReference(row, hashText) : undefined;
    if (verified) references.push(verified);
    else issues.push('A duplicate or altered file reference remains preserved and inert.');
  }
  return { references, issues };
}

export async function planDataViewerStructureReference(records: readonly JsonRecord[], projectId: string, revision: number,
  capturedAt: string, rawText: string, hashText: (text: string) => Promise<string>) {
  projectIdentity(projectId, revision, capturedAt);
  inspectDataViewerStructureFile(rawText);
  const rawSHA256 = await hashText(rawText);
  if (!digest(rawSHA256)) return fail('Invalid file hash.');
  const id = kind + ':' + rawSHA256;
  const matching = records.filter(record => record.id === id);
  if (matching.length) {
    const verified = matching.length === 1 ? await verifyDataViewerStructureReference(matching[0], hashText) : undefined;
    if (!verified || matching[0].rawText !== rawText) return fail('An altered or duplicate file reference was preserved.');
    return { record: matching[0], created: false };
  }
  if (records.filter(record => record.kind === kind).length >= dataViewerStructureImportLimits.records) return fail('This project has reached the file-reference limit.');
  const record = body(projectId, revision, capturedAt, rawText, rawSHA256);
  const recordSHA256 = await hashText(JSON.stringify(record));
  if (!digest(recordSHA256)) return fail('Invalid reference hash.');
  return { record: { ...record, recordSHA256 } as JsonRecord, created: true };
}
