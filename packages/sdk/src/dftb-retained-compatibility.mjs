import { inspectDFTBParameterCoverage } from './dftb-parameter-preflight.mjs';
import { canonicalPackJson } from '../../data/src/pack.ts';
import { sha256Text } from '../../chains/src/sha256.ts';

const pack = Object.freeze({ id: 'crystal:real:curated-v1',
  version: 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955',
  manifestSHA256: '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3',
  catalogueHash: '7834cefe7a4d3acbcfe28496d6d12bd24475946fc06a8a30d05f8987420519ab' });
const cohortRecords = new Set(['JVASP-10076','JVASP-32','JVASP-110','JVASP-1231','JVASP-48','JVASP-91','JVASP-8101',
  'JVASP-9409','JVASP-1219','JVASP-17291','JVASP-101','JVASP-87336','JVASP-42723','JVASP-43052','JVASP-116',
  'JVASP-34228','JVASP-23862','JVASP-8555','JVASP-1002','JVASP-7577','JVASP-41','JVASP-4516','JVASP-284',
  'JVASP-287','JVASP-104','JVASP-5','JVASP-1195','JVASP-7923']);
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const fail = code => { throw Object.assign(Error('Retained DFTB compatibility unavailable.'), { code }); };
const samePack = value => value && value.id === pack.id && value.version === pack.version &&
  value.manifestSHA256 === pack.manifestSHA256 && value.catalogueHash === pack.catalogueHash;

async function selection(record, context) {
  if (!record || !samePack(record.pack) || typeof record.structureId !== 'string' || !record.structureId ||
      !hash(record.structureSHA256) || !Array.isArray(record.sites) || !record.sites.length ||
      !Array.isArray(record.sources) || !record.sources.length ||
      !record.structure || record.structure.id !== record.structureId ||
      record.sites.some(site => !site || typeof site.siteId !== 'string' || typeof site.element !== 'string'))
    fail('SOURCE_BINDING_INVALID');
  const computed = await sha256Text(canonicalPackJson(record.structure));
  const expectedSites = record.structure.sites?.map(site => ({ siteId: site.id, element: site.species?.[0]?.element }));
  const originalRecord = record.structure.id.match(/:(JVASP-[A-Za-z0-9]+):structure$/)?.[1];
  const source = record.structure.provenance?.sources?.find(item => item.id === 'jarvis-dft-6815699-v11' &&
    item.snapshotHash === 'f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5' && item.license === 'CC BY 4.0');
  if (computed !== record.structureSHA256 || JSON.stringify(expectedSites) !== JSON.stringify(record.sites) ||
      !cohortRecords.has(originalRecord) || !source || !record.sources.some(item => item.id === source.id &&
        item.sha256 === source.snapshotHash && item.license === source.license))
    fail('SOURCE_BINDING_INVALID');
  return { ...context, structureId: record.structureId, structureSHA256: record.structureSHA256,
    boundary: 'periodic-3d', sites: record.sites, selectedSiteIds: record.sites.map(site => site.siteId) };
}

function identity(row) {
  return [row.structureId, row.structureSHA256, row.familyId, row.release, row.manifestSHA256].join('|');
}

/** Inspect caller-selected metadata for at most 28 pinned retained structures. No member files are opened. */
export async function inspectRetainedDFTBCompatibility({ records, context, releases, lookup = 'structure' }, signal) {
  if (!Array.isArray(records) || records.length < 1 || records.length > 28 ||
      !context || typeof context !== 'object' || Array.isArray(context) || !Array.isArray(releases) || releases.length > 8 ||
      !['structure', 'release'].includes(lookup)) fail('RESOURCE_LIMIT');
  if (new Set(records.map(row => row?.structureId)).size !== records.length) fail('DUPLICATE_RECORD');
  const selections = await Promise.all(records.map(record => selection(record, context)));
  const reports = [];
  // Existing service bounds each native query to 12 records. Keep one exact shared scenario and family set.
  if (lookup === 'structure') {
    for (const selected of selections) {
      const report = await inspectDFTBParameterCoverage({
        lookup: { by: 'structure', structureId: selected.structureId }, selections: [selected], releases
      }, signal);
      reports.push(...report.results);
    }
  } else if (!releases.length) {
    for (const selected of selections) {
      const report = await inspectDFTBParameterCoverage({
        lookup: { by: 'structure', structureId: selected.structureId }, selections: [selected], releases
      }, signal);
      reports.push(...report.results);
    }
  } else {
    for (let start = 0; start < selections.length; start += 12) {
      const batch = selections.slice(start, start + 12);
      for (const release of releases) {
        const report = await inspectDFTBParameterCoverage({
          lookup: { by: 'release', familyId: release.familyId, release: release.release,
            manifestSHA256: release.manifestSHA256 }, selections: batch, releases
        }, signal);
        reports.push(...report.results);
      }
    }
  }
  const rows = reports.flatMap(result => result.rows.map(row => ({
    key: identity({ structureId: result.structureId, structureSHA256: result.structureSHA256, ...row }),
    structureId: result.structureId, structureSHA256: result.structureSHA256,
    familyId: row.familyId, release: row.release, manifestSHA256: row.manifestSHA256,
    outputs: row.outputReview, firstFailure: row.outputReview.find(item => item.decision === 'excluded')?.reasons[0] ?? null,
    missingElements: row.missingElements, missingElementTerms: row.missingElementTerms,
    missingOrderedPairs: row.missingPairs, missingPairTerms: row.missingPairTerms,
    evidenceIssues: row.evidenceIssues, sourceRecord: row.sourceRecord,
    parameterRightsStatus: row.rightsVerified ? 'verified' : 'unverified',
    parametersOpened: row.parametersOpened, scientificValidation: row.scientificValidation,
    executionAvailable: row.executionAvailable, eligibleToRun: row.eligibleToRun
  })));
  const unique = new Map();
  for (const row of rows) {
    const prior = unique.get(row.key);
    if (prior && JSON.stringify(prior) !== JSON.stringify(row)) fail('SURFACE_DISAGREEMENT');
    unique.set(row.key, row);
  }
  const recordsWithNoMethod = reports.filter(result => !result.rows.length).length;
  return { schema: 'retained-dftb-compatibility@1', pack, requestCount: selections.length,
    distinctRecordMethodPairs: unique.size, recordsWithNoDeclaredMethod: recordsWithNoMethod,
    requestedOutputs: [...context.outputs], rows: [...unique.values()],
    sourceRights: 'structure-source-rights-do-not-establish-parameter-member-rights',
    filesInspected: 0, archiveOpened: false, solverExecuted: false, modelsAdmitted: 0,
    scientificQualification: false, executionAvailable: false, eligibleToRun: false };
}

/** Merge independently transported surface reports; count a record-method pair once and reject disagreement. */
export function reduceDFTBCompatibilitySurfaces(surfaceReports) {
  if (!Array.isArray(surfaceReports) || !surfaceReports.length || surfaceReports.length > 4 ||
      surfaceReports.some(row => !row || !Array.isArray(row.rows))) fail('VALIDATION_FAILED');
  const unique = new Map();
  for (const report of surfaceReports) for (const row of report.rows) {
    const prior = unique.get(row.key);
    if (prior && JSON.stringify(prior) !== JSON.stringify(row)) fail('SURFACE_DISAGREEMENT');
    unique.set(row.key, row);
  }
  return { schema: 'retained-dftb-surface-reduction@1', surfaceCount: surfaceReports.length,
    recordMethodPairs: unique.size, rows: [...unique.values()], scientificQualification: false,
    executionAvailable: false, eligibleToRun: false };
}
