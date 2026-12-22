import type { JsonRecord, JsonValue } from '../../../packages/contracts/generated/dtos.js';
import type { ProjectEnvelope, ProjectRun } from '../../../packages/projects/src/store.ts';
import type { ResearchPackageHash } from '../../../packages/projects/src/research-package.ts';
import type { WorkbenchProjectSession } from './project-session.ts';
import type { ResultExportHooks } from './result-export.ts';
import { canonicalJson } from '../../../packages/artifacts/src/store.ts';
import { canonical, inspect, parseJSON } from '../../../packages/imports/src/json.ts';
import { ResearchPackageError } from '../../../packages/projects/src/research-package.ts';

type ReportBoundary = 'REPORT_BINDING' | 'REPORT_TEXT' | 'REPORT_SHAPE' | 'REPORT_SNAPSHOT' | 'REPORT_ARTIFACT';
const invalid = (reportBoundary: ReportBoundary = 'REPORT_BINDING'): never => {
  throw Object.assign(new ResearchPackageError('INTEGRITY_MISMATCH'), { reportBoundary });
};
const record = (value: unknown): value is JsonRecord => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const digest = /^[a-f0-9]{64}$/;
const textBytes = (text: string) => new TextEncoder().encode(text).length;

/** Verify internal consistency with retained history. This does not authenticate imported reports. */
async function verifyReport(value: JsonRecord, run: Readonly<ProjectRun>, hash: ResearchPackageHash) {
  inspect(value);
  if (value.kind !== 'project-result-report' || value.version !== 1 || value.runId !== run.runId ||
    value.runHash !== run.hash || typeof value.bindingSHA256 !== 'string' || !digest.test(value.bindingSHA256) ||
    !record(value.report)) return invalid();
  const { bindingSHA256, ...body } = value;
  if (await hash(canonical(body)) !== bindingSHA256) return invalid();
  const report = value.report;
  if (report.format !== 'crystal-result-text' || report.version !== 1 || report.encoding !== 'utf-8' ||
    report.mediaType !== 'application/json' || typeof report.text !== 'string' ||
    typeof report.sha256 !== 'string' || !digest.test(report.sha256) ||
    report.bytes !== textBytes(report.text) || await hash(report.text) !== report.sha256) return invalid('REPORT_TEXT');
  let result: unknown;
  try { result = parseJSON(report.text); } catch { return invalid('REPORT_TEXT'); }
  if (!record(result) || result.format !== 'crystal-results' || result.schema !== 1 || result.kind !== 'run' ||
    !record(result.run) || !Array.isArray(result.artifacts)) return invalid('REPORT_SHAPE');
  const snapshot = result.run;
  if (snapshot.runId !== run.runId || snapshot.originalRunHash !== run.hash ||
    snapshot.projectRevision !== run.projectRevision || snapshot.state !== run.state ||
    !same(snapshot.source, run.source) || !same(snapshot.input, run.input) || !same(snapshot.packs, run.packs) ||
    !same(snapshot.manifest, run.manifest) || !same(snapshot.artifacts, run.artifacts) ||
    result.artifacts.length !== run.artifacts.length) return invalid('REPORT_SNAPSHOT');
  for (const [index, artifact] of result.artifacts.entries()) {
    const summary = run.artifacts[index];
    if (!record(artifact) || !same(artifact.summary, summary) || !['json', 'table'].includes(String(artifact.format)) ||
      typeof artifact.rowType !== 'string' || !Object.hasOwn(artifact, 'value')) return invalid('REPORT_ARTIFACT');
    const payload = { format: artifact.format, kind: summary.kind, value: artifact.value, rowType: artifact.rowType,
      source: run.source, provenance: summary.provenance };
    if (await hash(canonicalJson(payload)) !== summary.hash || textBytes(canonicalJson(artifact.value)) !== summary.bytes)
      return invalid('REPORT_ARTIFACT');
  }
}

/** Retain only by explicit native action. Exporting a result alone never edits the project. */
export async function retainProjectResultReport(session: WorkbenchProjectSession, expectedRevision: number,
  runId: string, hooks: Omit<ResultExportHooks, 'run'>) {
  const project = session.state.project;
  if (project.revision !== expectedRevision) throw Object.assign(new Error('Project revision changed.'), { code: 'REVISION_CONFLICT' });
  const run = project.runs.find(row => row.runId === runId);
  if (!run) return invalid();
  const { prepareResultExport } = await import('./result-export.ts');
  const prepared = await prepareResultExport({ kind: 'run', runId, format: 'json' }, { ...hooks, run });
  const body = { kind: 'project-result-report', version: 1, runId, runHash: run.hash, report: prepared.value } as JsonRecord;
  const bindingSHA256 = await hooks.hash(canonical(body));
  const retained: JsonRecord = { ...body, bindingSHA256 };
  await verifyReport(retained, run, hooks.hash);
  if (hooks.signal?.aborted) throw Object.assign(new Error('Report retention cancelled.'), { code: 'CANCELLED' });
  // The queued CAS preserves intervening edits. A committed result is returned
  // even if the caller changes selection after the commit.
  const committed = await session.appendAuthoredRecords(expectedRevision, [retained]);
  return { ...committed, bindingSHA256, projectId: project.id };
}

/** Include each distinct retained report across revisions, preserving historical records. */
export async function projectResultReports(project: Readonly<ProjectEnvelope>, hash: ResearchPackageHash): Promise<JsonValue[]> {
  const reports: JsonValue[] = [], seen = new Set<string>();
  for (const revision of project.revisions) for (const item of revision.document.authoredRecords) {
    if (item.kind !== 'project-result-report') continue;
    const run = project.runs.find(row => row.runId === item.runId);
    if (!run) return invalid();
    await verifyReport(item, run, hash);
    const key = String(item.bindingSHA256);
    if (!seen.has(key)) { seen.add(key); reports.push(item); }
    if (reports.length > 64) throw new ResearchPackageError('RESOURCE_LIMIT');
  }
  return reports;
}
