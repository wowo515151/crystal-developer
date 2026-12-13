import type { JsonRecord } from '../../contracts/generated/dtos.js';
import { canonicalPackJson } from './pack.ts';
import excerpt from './documentary-evidence/nist-jv25-transport-observation-v2.json' with { type: 'json' };

export const transportSourceObservationKind = 'transport-source-observation-reference';
export const transportSourceObservationPayloadSHA256 = 'ab6e9a0606e82f84ed64d749b2d76f70fe0c9ed3d4f841db29708fb591dba10c';
export const transportSourceObservationPayloadBytes = 2966;
export const transportSourceObservationArtifactId = 'nist-jv25-transport-observation-v2';
export const transportSourceObservationArtifactPath = 'packages/data/src/documentary-evidence/nist-jv25-transport-observation-v2.json';

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
const template = deepFreeze(clone(excerpt)) as JsonRecord;
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function fail(message: string): never { throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED' }); }
function projectId(value: unknown): value is string { return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,199}$/.test(value); }

function canonicalTemplate(): string {
  const encoded = canonicalPackJson(template);
  const bytes = new TextEncoder().encode(encoded);
  if (bytes.length !== transportSourceObservationPayloadBytes) fail('The bundled documentary excerpt does not match its approved byte length.');
  return encoded;
}

function bodyFor(activeProjectId: string): JsonRecord {
  if (!projectId(activeProjectId)) fail('An active project ID is required for a source observation reference.');
  const sourceIdentity = template.sourceIdentity as Record<string, unknown>;
  return {
    kind: transportSourceObservationKind,
    version: 1,
    id: `${transportSourceObservationKind}:${String(sourceIdentity.id)}`,
    projectId: activeProjectId,
    artifact: { id: transportSourceObservationArtifactId, path: transportSourceObservationArtifactPath,
      bytes: transportSourceObservationPayloadBytes, sha256: transportSourceObservationPayloadSHA256 },
    scope: 'limited-attributed-factual-display-only',
    scientificPropertyAdmitted: false,
  };
}

/** Returns a detached, recursively frozen copy of the one approved inert excerpt. */
export function getTransportSourceObservationExcerpt(): JsonRecord {
  canonicalTemplate();
  return deepFreeze(clone(template));
}

/** Verify the imported JSON artifact through the existing host hash capability. */
export async function verifyTransportSourceObservationArtifact(hashText: (text: string) => Promise<string>): Promise<boolean> {
  try { return await hashText(canonicalTemplate()) === transportSourceObservationPayloadSHA256; }
  catch { return false; }
}

/** Build a project-bound documentary reference; this is not a scientific PropertyRecord. */
export async function buildTransportSourceObservationReference(activeProjectId: string,
  hashText: (text: string) => Promise<string>): Promise<JsonRecord> {
  if (!await verifyTransportSourceObservationArtifact(hashText)) fail('The bundled source observation failed its approved artifact hash.');
  const body = bodyFor(activeProjectId);
  const bindingSHA256 = await hashText(canonicalPackJson(body));
  if (!digest(bindingSHA256)) fail('The source observation reference digest is invalid.');
  return { ...body, bindingSHA256 };
}

async function verifyAgainstProject(value: unknown, expectedProjectId: string,
  hashText: (text: string) => Promise<string>): Promise<boolean> {
  if (!await verifyTransportSourceObservationArtifact(hashText) || !value || typeof value !== 'object' || Array.isArray(value)) return false;
  const stored = value as Record<string, unknown>;
  const keys = ['artifact', 'bindingSHA256', 'id', 'kind', 'projectId', 'scope', 'scientificPropertyAdmitted', 'version'];
  if (Object.keys(stored).sort().join(',') !== keys.sort().join(',') || stored.kind !== transportSourceObservationKind
    || stored.version !== 1 || stored.projectId !== expectedProjectId || stored.scope !== 'limited-attributed-factual-display-only'
    || stored.scientificPropertyAdmitted !== false || !digest(stored.bindingSHA256)) return false;
  try {
    const { bindingSHA256, ...body } = stored;
    return canonicalPackJson(body) === canonicalPackJson(bodyFor(expectedProjectId))
      && await hashText(canonicalPackJson(body)) === bindingSHA256;
  } catch { return false; }
}

export interface TransportSourceObservationReadback {
  readonly observations: readonly JsonRecord[];
  readonly issues: readonly JsonRecord[];
}

/** Resolve only current-project authoredRecords against the one bundled, hash-verified excerpt. */
export async function resolveTransportSourceObservationReferences(authoredRecords: readonly JsonRecord[], activeProjectId: string,
  hashText: (text: string) => Promise<string>): Promise<TransportSourceObservationReadback> {
  const candidates = authoredRecords.map((value, index) => ({ value, index }))
    .filter(item => item.value.kind === transportSourceObservationKind);
  if (!candidates.length) return { observations: [], issues: [] };
  if (candidates.length > 1) return { observations: [], issues: candidates.slice(0, 100).map(({ value, index }) => ({
    status: 'invalid', position: index + 1, id: typeof value.id === 'string' ? value.id.slice(0, 100) : '(missing)',
    reason: 'Multiple source observation references are present; all remain preserved and inert.' })) };
  const { value, index } = candidates[0];
  const issue = (reason: string): TransportSourceObservationReadback => ({ observations: [], issues: [{ status: 'invalid',
    position: index + 1, id: typeof value.id === 'string' ? value.id.slice(0, 100) : '(missing)', reason }] });
  if (value.projectId !== activeProjectId) {
    if (!projectId(value.projectId) || !await verifyAgainstProject(value, value.projectId, hashText)) {
      return issue('Copied or edited source observation reference is invalid and remains preserved without repair.');
    }
    return issue('This saved source observation belongs to another project and remains inert; relinking is unsupported.');
  }
  if (!await verifyAgainstProject(value, activeProjectId, hashText)) return issue('Saved source observation reference failed artifact or record integrity validation; original bytes remain unchanged.');
  return { observations: [{ record: deepFreeze(clone(value)), excerpt: getTransportSourceObservationExcerpt() }], issues: [] };
}

/** Plan an idempotent single-record append; foreign or invalid saved references are never rewritten. */
export async function planTransportSourceObservationAppend(authoredRecords: readonly JsonRecord[], activeProjectId: string,
  hashText: (text: string) => Promise<string>): Promise<{ readonly record: JsonRecord; readonly created: boolean }> {
  const existing = authoredRecords.filter(value => value.kind === transportSourceObservationKind);
  if (existing.length > 1) fail('Multiple source observation references are present; saved bytes remain unchanged.');
  if (existing.length === 1) {
    const readback = await resolveTransportSourceObservationReferences(authoredRecords, activeProjectId, hashText);
    if (readback.issues.length || readback.observations.length !== 1) fail('An existing source observation reference is invalid or belongs to another project; relinking is unsupported.');
    return { record: existing[0], created: false };
  }
  return { record: await buildTransportSourceObservationReference(activeProjectId, hashText), created: true };
}
