import type { JsonRecord } from '../../contracts/generated/dtos.js';
import { canonicalPackJson } from './pack.ts';

export const studyProcessReferenceLinkKind = 'study-process-reference-link';
export const studyProcessReferenceLinkLabel = 'documentary / nominal MgO relevance';
const limitations = ['Documentary association only; no phase, specimen, property, or product-form join is admitted.',
  'The selected cost worksheet remains user-authored assumptions; accepted yield, cost per accepted mass, and financial rankability remain unknown.'];
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function fail(message: string): never { throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED' }); }

function identityBody(projectId: string, study: JsonRecord, route: JsonRecord, worksheet: JsonRecord): JsonRecord {
  const pack = study.pack as Record<string, unknown>;
  const material = study.material as Record<string, unknown>;
  if (typeof projectId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(projectId)
    || study.kind !== 'shared-material-study' || !hash(study.bindingSHA256)
    || !record(pack) || typeof pack.id !== 'string' || typeof pack.version !== 'string' || !hash(pack.manifestSHA256)
    || !record(material) || material.formulaLabel !== 'MgO' || typeof material.phaseId !== 'string'
    || typeof material.structureId !== 'string' || !hash(material.structureSHA256)
    || route.kind !== 'literature-process-route-reference' || typeof route.id !== 'string' || !hash(route.bindingSHA256)
    || worksheet.kind !== 'mgo-process-cost-worksheet' || typeof worksheet.id !== 'string'
    || !Number.isSafeInteger(worksheet.version) || worksheet.routeReferenceId !== route.id) {
    fail('A current, validated same-project study, literature route, and cost worksheet are required.');
  }
  return {
    kind: studyProcessReferenceLinkKind, version: 1,
    id: `${studyProcessReferenceLinkKind}:${study.bindingSHA256}:${worksheet.id}`,
    projectId,
    label: studyProcessReferenceLinkLabel,
    physicalJoin: 'not-admitted',
    study: { bindingSHA256: study.bindingSHA256,
      pack: { id: pack.id, version: pack.version, manifestSHA256: pack.manifestSHA256 },
      phaseId: material.phaseId, structureId: material.structureId, structureSHA256: material.structureSHA256 },
    route: { id: route.id, bindingSHA256: route.bindingSHA256 },
    worksheet: { id: worksheet.id, version: worksheet.version },
    limitations,
  };
}

/** Build one same-project documentary link from records already validated by the current native readback. */
export async function buildStudyProcessReferenceLink(projectId: string, study: JsonRecord, route: JsonRecord,
  worksheet: JsonRecord, hashText: (text: string) => Promise<string>): Promise<JsonRecord> {
  const body = identityBody(projectId, study, route, worksheet);
  const worksheetBindingSHA256 = await hashText(canonicalPackJson(worksheet));
  if (!hash(worksheetBindingSHA256)) fail('Selected worksheet digest is invalid.');
  const bound = { ...body, worksheet: { ...(body.worksheet as JsonRecord), bindingSHA256: worksheetBindingSHA256 } };
  return { ...bound, bindingSHA256: await hashText(canonicalPackJson(bound)) };
}

async function validLink(value: unknown, hashText: (text: string) => Promise<string>): Promise<boolean> {
  if (!record(value) || value.kind !== studyProcessReferenceLinkKind || value.version !== 1 || !hash(value.bindingSHA256)) return false;
  const { bindingSHA256, ...body } = value;
  const keys = ['kind', 'version', 'id', 'projectId', 'label', 'physicalJoin', 'study', 'route', 'worksheet', 'limitations'];
  if (Object.keys(body).sort().join(',') !== keys.sort().join(',')) return false;
  if (body.version !== 1 || typeof body.projectId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(body.projectId)
    || body.label !== studyProcessReferenceLinkLabel || body.physicalJoin !== 'not-admitted'
    || !record(body.study) || !record(body.study.pack) || !record(body.route) || !record(body.worksheet)
    || Object.keys(body.study).sort().join(',') !== 'bindingSHA256,pack,phaseId,structureId,structureSHA256'
    || Object.keys(body.study.pack).sort().join(',') !== 'id,manifestSHA256,version'
    || Object.keys(body.route).sort().join(',') !== 'bindingSHA256,id'
    || Object.keys(body.worksheet).sort().join(',') !== 'bindingSHA256,id,version'
    || typeof body.study.pack.id !== 'string' || typeof body.study.pack.version !== 'string'
    || typeof body.study.phaseId !== 'string' || typeof body.study.structureId !== 'string'
    || typeof body.route.id !== 'string' || typeof body.worksheet.id !== 'string'
    || !Number.isSafeInteger(body.worksheet.version) || Number(body.worksheet.version) < 1
    || !Array.isArray(body.limitations) || canonicalPackJson(body.limitations) !== canonicalPackJson(limitations)
    || !hash(body.study.bindingSHA256) || !hash(body.study.pack.manifestSHA256) || !hash(body.study.structureSHA256)
    || !hash(body.route.bindingSHA256) || !hash(body.worksheet.bindingSHA256)) return false;
  if (body.id !== `${studyProcessReferenceLinkKind}:${body.study.bindingSHA256}:${body.worksheet.id}`) return false;
  return await hashText(canonicalPackJson(body)) === bindingSHA256;
}

export interface StudyProcessReferenceLinkReadback {
  readonly links: readonly JsonRecord[];
  readonly issues: readonly JsonRecord[];
}

/** Resolve links only against the active project's authored records and its independently validated current readbacks. */
export async function resolveStudyProcessReferenceLinks(authoredRecords: readonly JsonRecord[], projectId: string,
  validStudies: readonly JsonRecord[], validRoutes: readonly JsonRecord[], validWorksheets: readonly JsonRecord[],
  hashText: (text: string) => Promise<string>): Promise<StudyProcessReferenceLinkReadback> {
  const candidates = authoredRecords.map((value, index) => ({ value, index }))
    .filter(entry => entry.value.kind === studyProcessReferenceLinkKind);
  if (candidates.length > 100) return { links: [], issues: [{ status: 'invalid', reason: 'Documentary link history exceeds the 100-record limit; saved bytes remain unchanged.' }] };
  const counts = new Map<string, number>();
  for (const { value } of candidates) if (typeof value.id === 'string') counts.set(value.id, (counts.get(value.id) ?? 0) + 1);
  const links: JsonRecord[] = [], issues: JsonRecord[] = [];
  for (const { value, index } of candidates) {
  const issue = (reason: string) => { issues.push({ status: 'invalid', position: index + 1,
    id: typeof value.id === 'string' ? value.id.slice(0, 100) : '(missing)', reason }); };
  if (typeof value.id === 'string' && counts.get(value.id)! > 1) { issue('Duplicate documentary link identity; all copies remain inert.'); continue; }
  if (!await validLink(value, hashText)) { issue('Saved documentary link failed record-integrity validation; original bytes remain unchanged.'); continue; }
  if (value.projectId !== projectId) { issue('Saved documentary link belongs to another project and remains inert; relink within this project.'); continue; }
  const studyRef = value.study as Record<string, unknown>, routeRef = value.route as Record<string, unknown>, worksheetRef = value.worksheet as Record<string, unknown>;
  const studies = validStudies.filter(study => study.bindingSHA256 === studyRef.bindingSHA256
    && record(study.pack) && study.pack.id === (studyRef.pack as Record<string, unknown>).id
    && study.pack.version === (studyRef.pack as Record<string, unknown>).version
    && study.pack.manifestSHA256 === (studyRef.pack as Record<string, unknown>).manifestSHA256
    && record(study.material) && study.material.formulaLabel === 'MgO' && study.material.phaseId === studyRef.phaseId
    && study.material.structureId === studyRef.structureId && study.material.structureSHA256 === studyRef.structureSHA256);
  const routes = validRoutes.filter(route => route.id === routeRef.id && route.bindingSHA256 === routeRef.bindingSHA256);
  const worksheets: JsonRecord[] = [];
  for (const worksheet of validWorksheets) {
    if (worksheet.id === worksheetRef.id && worksheet.version === worksheetRef.version
      && worksheet.routeReferenceId === routeRef.id && await hashText(canonicalPackJson(worksheet)) === worksheetRef.bindingSHA256) worksheets.push(worksheet);
  }
  if (studies.length !== 1) { issue('Referenced study is missing, ambiguous, or differs from the current registered-catalogue readback.'); continue; }
  if (routes.length !== 1) { issue('Referenced documentary route is missing, ambiguous, or differs from the current canonical route.'); continue; }
  if (worksheets.length !== 1) { issue('Referenced worksheet is missing, ambiguous, or differs from the current validated worksheet history.'); continue; }
  links.push(value);
  }
  return { links, issues };
}
