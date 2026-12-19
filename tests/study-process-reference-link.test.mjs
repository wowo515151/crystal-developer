import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { canonicalPackJson } from '../packages/data/src/pack.ts';
import { buildStudyProcessReferenceLink, resolveStudyProcessReferenceLinks } from '../packages/data/src/study-process-reference-link.ts';

const here = dirname(fileURLToPath(import.meta.url));
const sourceRoot = resolve(here, '..');
const hashText = async value => createHash('sha256').update(value, 'utf8').digest('hex');
const digest = value => createHash('sha256').update(value, 'utf8').digest('hex');
const h = ch => ch.repeat(64);
const projectId = 'candidate-project';
const study = { kind: 'shared-material-study', version: 1, bindingSHA256: h('a'), pack: { id: 'crystal:real:curated-v1', version: '1.0.0', manifestSHA256: h('b') },
  material: { formulaLabel: 'MgO', phaseId: 'MgO-phase', structureId: 'MgO-structure', structureSHA256: h('c'), measuredSpecimen: { status: 'unknown' }, physicalProductForm: { status: 'unknown' } } };
const route = { kind: 'literature-process-route-reference', version: 1, id: 'mgo-literature-route:batch-ii-fraction-ii', bindingSHA256: h('d') };
const worksheet = { kind: 'mgo-process-cost-worksheet', version: 1, id: 'mgo-literature-route:batch-ii-fraction-ii:cost:v1', routeReferenceId: route.id,
  authority: 'user-input', result: { costTotal: null, costPerAcceptedKg: null, financiallyRankable: false } };
async function rebindStudy(link, value) {
  const forged = structuredClone(link);
  forged.study.bindingSHA256 = value.bindingSHA256;
  forged.study.pack = { id: value.pack.id, version: value.pack.version, manifestSHA256: value.pack.manifestSHA256 };
  forged.study.phaseId = value.material.phaseId;
  forged.study.structureId = value.material.structureId;
  forged.study.structureSHA256 = value.material.structureSHA256;
  forged.id = `study-process-reference-link:${value.bindingSHA256}:${forged.worksheet.id}`;
  delete forged.bindingSHA256;
  forged.bindingSHA256 = await hashText(canonicalPackJson(forged));
  return forged;
}

test('production builder and strict resolver save one documentary same-project chain without modifying its sources', async () => {
  const before = canonicalPackJson({ study, route, worksheet });
  const link = await buildStudyProcessReferenceLink(projectId, study, route, worksheet, hashText);
  const result = await resolveStudyProcessReferenceLinks([study, route, worksheet, link], projectId, [study], [route], [worksheet], hashText);
  assert.deepEqual(result, { links: [link], issues: [] });
  assert.equal(link.label, 'documentary / nominal MgO relevance');
  assert.equal(link.physicalJoin, 'not-admitted');
  assert.equal((link.worksheet).bindingSHA256, digest(canonicalPackJson(worksheet)));
  assert.equal(canonicalPackJson({ study, route, worksheet }), before);
  const worksheet2 = { ...worksheet, version: 2, id: worksheet.id.replace(/v1$/, 'v2') };
  const reopenedAfterAppend = await resolveStudyProcessReferenceLinks([study, route, worksheet, worksheet2, link], projectId, [study], [route], [worksheet, worksheet2], hashText);
  assert.deepEqual(reopenedAfterAppend, { links: [link], issues: [] });
});

test('wrong source record or pack identity does not self-authorize a link hash', async () => {
  const link = await buildStudyProcessReferenceLink(projectId, study, route, worksheet, hashText);
  const otherStudy = structuredClone(study); otherStudy.pack.manifestSHA256 = h('e');
  const packResult = await resolveStudyProcessReferenceLinks([link], projectId, [otherStudy], [route], [worksheet], hashText);
  assert.equal(packResult.links.length, 0);
  assert.match(packResult.issues[0].reason, /current registered-catalogue/);
  const missing = await resolveStudyProcessReferenceLinks([link], projectId, [], [route], [worksheet], hashText);
  assert.equal(missing.links.length, 0);
  assert.match(missing.issues[0].reason, /Referenced study is missing/);
});

test('only the trusted exact MgO formula can receive nominal MgO relevance', async () => {
  const link = await buildStudyProcessReferenceLink(projectId, study, route, worksheet, hashText);
  const wrongFormula = { ...structuredClone(study), bindingSHA256: h('8'), material: { ...study.material, formulaLabel: 'Si' } };
  const missingFormula = { ...structuredClone(study), bindingSHA256: h('9'), material: { ...study.material } };
  delete missingFormula.material.formulaLabel;
  await assert.rejects(buildStudyProcessReferenceLink(projectId, wrongFormula, route, worksheet, hashText), { code: 'VALIDATION_FAILED' });
  await assert.rejects(buildStudyProcessReferenceLink(projectId, missingFormula, route, worksheet, hashText), { code: 'VALIDATION_FAILED' });
  await assert.rejects(buildStudyProcessReferenceLink(123, study, route, worksheet, hashText), { code: 'VALIDATION_FAILED' });
  for (const unsupported of [wrongFormula, missingFormula]) {
    const recomputed = await rebindStudy(link, unsupported);
    const reopened = await resolveStudyProcessReferenceLinks([recomputed], projectId, [unsupported], [route], [worksheet], hashText);
    assert.equal(reopened.links.length, 0);
    assert.match(reopened.issues[0].reason, /current registered-catalogue/);
  }
});

test('stale worksheet, cross-project copy, and duplicate saved links remain invalid and inert', async () => {
  const link = await buildStudyProcessReferenceLink(projectId, study, route, worksheet, hashText);
  const staleWorksheet = { ...worksheet, result: { costTotal: '1', costPerAcceptedKg: null, financiallyRankable: false } };
  const stale = await resolveStudyProcessReferenceLinks([link], projectId, [study], [route], [staleWorksheet], hashText);
  assert.equal(stale.links.length, 0);
  assert.match(stale.issues[0].reason, /worksheet is missing/);
  const staleRoute = { ...route, bindingSHA256: h('f') };
  const staleRouteResult = await resolveStudyProcessReferenceLinks([link], projectId, [study], [staleRoute], [worksheet], hashText);
  assert.equal(staleRouteResult.links.length, 0);
  assert.match(staleRouteResult.issues[0].reason, /documentary route is missing/);
  const copied = await resolveStudyProcessReferenceLinks([link], 'another-project', [study], [route], [worksheet], hashText);
  assert.equal(copied.links.length, 0);
  assert.match(copied.issues[0].reason, /another project/);
  const duplicate = await resolveStudyProcessReferenceLinks([link, structuredClone(link)], projectId, [study], [route], [worksheet], hashText);
  assert.equal(duplicate.links.length, 0);
  assert.equal(duplicate.issues.length, 2);
  const tampered = structuredClone(link); tampered.study.pack.id = 'unregistered-pack';
  const invalidIntegrity = await resolveStudyProcessReferenceLinks([tampered], projectId, [study], [route], [worksheet], hashText);
  assert.equal(invalidIntegrity.links.length, 0);
  assert.match(invalidIntegrity.issues[0].reason, /integrity validation/);
});

test('maintained R1 save/readback and UI expose only validated saved-link navigation', async () => {
  const [workbench, session, panel] = await Promise.all([
    readFile(resolve(sourceRoot, 'apps/headless/src/r1-workbench.ts'), 'utf8'),
    readFile(resolve(sourceRoot, 'apps/headless/src/workbench-session.ts'), 'utf8'),
    readFile(resolve(sourceRoot, 'apps/web/src/shared-material-study.tsx'), 'utf8'),
  ]);
  assert.match(workbench, /buildStudyProcessReferenceLink\(/);
  assert.match(workbench, /resolveStudyProcessReferenceLinks\(/);
  assert.match(workbench, /value\.material\.formulaLabel === 'MgO'/);
  assert.match(workbench, /existing\.filter\(value => value\.id === link\.id\)/);
  assert.match(workbench, /appendAuthoredRecords\(expectedProjectRevision, matching\.length \? \[\] : \[link\]\)/);
  assert.match(session, /saveStudyProcessReferenceLink/);
  assert.match(session, /studyProcessReferenceLinkIssues/);
  assert.match(panel, /documentary \/ nominal MgO relevance/);
  assert.match(panel, /physical join is not admitted/);
  assert.match(panel, /Choose a saved MgO source study/);
  assert.match(panel, /filter\(study => row\(study\.material\)\.formulaLabel === 'MgO'\)/);
  assert.match(panel, /Selected saved worksheet/);
  assert.match(panel, /subtotal\.coveredCategories\.length/);
  assert.doesNotMatch(workbench + session + panel, /financiallyRankable\s*[:=]\s*true|physicalJoin\s*[:=]\s*['"]admitted/);
});
